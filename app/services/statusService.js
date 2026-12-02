import pools from '../db/pools.js';
import config from '../config.js';
import { isNodeOffline } from '../db/nodeState.js';
import { getRecoveryStatus } from './recoveryService.js';

export async function getSystemStatus(recordId) {
  const appNodeId = Number(config.NODE_ID || 0);
  const nodes = await Promise.all(pools.map(async (pool, nodeId) => {
    const node = { nodeId, simulatedOffline: isNodeOffline(nodeId) };

    try {
      const [server] = await pool.execute('SELECT VERSION() AS databaseVersion');
      node.databaseVersion = server[0]?.databaseVersion || 'unknown';
      const [counts] = await pool.execute(
        'SELECT status, COUNT(*) AS count FROM replication_log GROUP BY status',
      );

      node.pending = Number(counts.find(row => row.status === 'pending')?.count || 0);
      node.applied = Number(counts.find(row => row.status === 'applied')?.count || 0);
      const [logs] = await pool.execute(
        'SELECT operation_id, record_id, operation, source_node, target_node, status, created_at, applied_at FROM replication_log ORDER BY log_id DESC LIMIT 20',
      );

      node.logs = logs;
      if (recordId !== undefined) {
        const [records] = await pool.execute('SELECT * FROM railway WHERE `Service:RDT-ID` = ?', [recordId]);
        const [versions] = await pool.execute(
          'SELECT company, CAST(version AS CHAR) AS version, source_node, is_deleted FROM record_versions WHERE record_id = ?',
          [recordId],
        );

        node.record = records[0] || null;
        node.version = versions[0] || null;
      }
      node.available = true;

    } catch (error) {
      node.available = false;
      node.error = error.code || 'DATABASE_ERROR';
    }
    return node;
  }));

  return {
    appNodeId,
    checkedAt: new Date().toISOString(),
    failureSimulationEnabled: config.ENABLE_FAILURE_SIMULATION,
    recovery: getRecoveryStatus(),
    nodes,
  };
}
