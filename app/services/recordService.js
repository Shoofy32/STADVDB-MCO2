//CRUD logic here

import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import config from '../config.js';
import pools from '../db/pools.js';
import { isConnectionError } from '../db/connectionErrors.js';
import { runTransaction } from '../db/transaction.js';
import { lockRecordVersion, saveRecordVersion, applyReplica } from './versionService.js';
import { getReadNodeIds, getWriteNodeIds } from '../sharding/router.js';

export async function readRecord(id, company, options = {}) {
  let connectionError;
  const nodeIds = getReadNodeIds(company);
  const localNodeId = Number(config.NODE_ID);

  if (nodeIds.includes(localNodeId) && nodeIds[0] !== localNodeId) nodeIds.reverse();

  for (const nodeId of nodeIds) {
    try {
      const query = async connection => {
        options.trace?.push({ nodeId, phase: 'begin', time: new Date().toISOString() });

        const [rows] = await connection.execute(
          'SELECT railway.*, versions.is_deleted AS replication_deleted FROM (SELECT ? AS record_id) AS lookup LEFT JOIN railway ON railway.`Service:RDT-ID` = lookup.record_id AND railway.`Service:Company` = ? LEFT JOIN record_versions AS versions ON versions.record_id = lookup.record_id AND versions.company = ?',
          [id, company, company],
        );

        options.trace?.push({ nodeId, phase: 'read', time: new Date().toISOString() });
        if (options.holdMs) await delay(options.holdMs);
        return rows;
      };

      const rows = options.holdMs ? await runTransaction(nodeId, query, true) : await query(pools[nodeId]);
      options.trace?.push({ nodeId, phase: 'commit', time: new Date().toISOString() });

      const { replication_deleted, ...record } = rows[0] || {};

      if (Number(replication_deleted) === 1) return { record: null, nodeId };

      if (record['Service:RDT-ID'] != null) return { record, nodeId };

    } catch (error) {
      if (!isConnectionError(error)) throw error;
      connectionError = error;
    }
  }

  if (connectionError) throw connectionError;
  return { record: null, nodeId: null };
}

export async function getRecord(id, company) {
  return (await readRecord(id, company)).record;
}

async function applyOperation(connection, operation, data) {
  const { id, type, company, number, cancelledStatus } = data;
  if (operation === 'create') {
    await connection.execute(
      'INSERT INTO railway (`Service:RDT-ID`, `Service:Type`, `Service:Company`, `Service:Train number`, `Service:Completely cancelled`) VALUES (?, ?, ?, ?, ?)',
      [id, type, company, number, cancelledStatus],
    );
    return data;
  }

  const [rows] = await connection.execute(
    'SELECT * FROM railway WHERE `Service:RDT-ID` = ? AND `Service:Company` = ? FOR UPDATE',
    [id, company],
  );
  if (rows.length === 0) {
    throw new Error('Row does not exist');
  }

  if (operation === 'update') {
    await connection.execute(
      'UPDATE railway SET `Service:Completely cancelled` = ? WHERE `Service:RDT-ID` = ? AND `Service:Company` = ?',
      [cancelledStatus, id, company],
    );
    return { ...rows[0], 'Service:Completely cancelled': Number(cancelledStatus) };
  }

  await connection.execute(
    'DELETE FROM railway WHERE `Service:RDT-ID` = ? AND `Service:Company` = ?',
    [id, company],
  );
}

export async function replicateWrite(entry) {
  const { operationId, sourceNodeId, targetNodeId, operation, data } = entry;

  const nodeIds = getWriteNodeIds(data.company);
  if (!['create', 'update', 'delete'].includes(operation) ||
      !nodeIds.includes(sourceNodeId) || !nodeIds.includes(targetNodeId) || sourceNodeId === targetNodeId ||
      String(entry.recordId) !== String(data.id) ||
      typeof data.version !== 'string' || !/^[1-9]\d*$/.test(data.version) ||
      (operation !== 'delete' && (!data.record || String(data.record.id) !== String(data.id) || data.record.company !== data.company))) {

    throw new Error('Invalid or legacy replication entry. Version metadata and a complete record snapshot are required; resolve this entry before replaying the queue.');
  }

  const [pending] = await pools[sourceNodeId].execute(
    "SELECT operation_id FROM replication_log WHERE target_node = ? AND status = 'pending' ORDER BY log_id LIMIT 1",
    [targetNodeId],
  );

  // later write shouldnt pass an earlier pending write from this source
  if (pending[0]?.operation_id !== operationId) return false;

  await runTransaction(targetNodeId, async connection => {
    const [receipt] = await connection.execute(
      'INSERT IGNORE INTO replication_receipts (operation_id) VALUES (?)',
      [operationId],
    );

    if (receipt.affectedRows === 1) {
      await applyReplica(connection, entry);
    }

  });

  await pools[sourceNodeId].execute(
    "UPDATE replication_log SET status = 'applied', applied_at = CURRENT_TIMESTAMP WHERE operation_id = ?",
    [operationId],
  );

  return true;
}

async function writeRecord(operation, data, options = {}) {
  const nodeIds = getWriteNodeIds(data.company);
  const localNodeId = Number(config.NODE_ID);

  if (nodeIds.includes(localNodeId) && nodeIds[0] !== localNodeId) nodeIds.reverse();

  const operationId = randomUUID();
  let connectionError;

  for (const sourceNodeId of nodeIds) {
    const targetNodeId = nodeIds.find(nodeId => nodeId !== sourceNodeId);
    let record;
    let loggedData;

    try {
      record = await runTransaction(sourceNodeId, async connection => {
        options.trace?.push({ nodeId: sourceNodeId, phase: 'begin', time: new Date().toISOString() });
        const current = await lockRecordVersion(connection, data.id, data.company);
        const version = (BigInt(current.version) + 1n).toString();
        const result = await applyOperation(connection, operation, data);
        const snapshot = operation === 'delete' ? null : operation === 'create' ? data : {
          id: data.id,
          type: result['Service:Type'],
          company: data.company,
          number: result['Service:Train number'],
          cancelledStatus: result['Service:Completely cancelled'],
        };

        loggedData = { ...data, version, record: snapshot };
        await saveRecordVersion(connection, data.id, version, sourceNodeId, operation === 'delete');

        await connection.execute(
          'INSERT INTO replication_log (operation_id, source_node, target_node, record_id, operation, payload) VALUES (?, ?, ?, ?, ?, ?)',
          [operationId, sourceNodeId, targetNodeId, data.id, operation, JSON.stringify(loggedData)],
        );

        options.trace?.push({ nodeId: sourceNodeId, phase: 'write', time: new Date().toISOString() });

        if (options.holdMs) await delay(options.holdMs);
        return result;
      });

      options.trace?.push({ nodeId: sourceNodeId, phase: 'commit', time: new Date().toISOString() });

    } catch (error) {
      if (!isConnectionError(error)) throw error;
      connectionError = error;
      continue;
    }

    let status = 'pending';
    try {
      if (await replicateWrite({ operationId, sourceNodeId, targetNodeId, recordId: data.id, operation, data: loggedData })) {
        status = 'applied';
      }
    } catch (error) {
      // local change and pending log are committed, delivery can be retried later
      console.error(`Replication ${operationId} is pending (${error.code || error.message}).`);
    }

    return { ...record, replication: { operationId, sourceNodeId, targetNodeId, version: loggedData.version, status } };
  }

  throw connectionError;
}

export async function createRecord({ id, type, company, number, cancelledStatus }, options = {}) {
  return writeRecord('create', { id, type, company, number, cancelledStatus }, options);
}

export async function updateRecord(id, cancelledStatus, company, options = {}) {
  return writeRecord('update', { id, cancelledStatus, company }, options);
}

export async function deleteRecord(id, company, options = {}) {
  return writeRecord('delete', { id, company }, options);
}
