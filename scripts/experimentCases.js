import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const cases = [
  ['C1', 'Concurrent reads on two nodes'],
  ['C2', 'Concurrent write and read'],
  ['C3', 'Concurrent writes on two nodes'],
  ['F1', 'Fragment write while central replication fails'],
  ['F2', 'Central recovers missed writes'],
  ['F3', 'Central write while fragment replication fails'],
  ['F4', 'Fragment recovers missed writes'],
];

function interval(transaction) {
  const begin = transaction.trace.find(event => event.phase === 'begin');
  const commit = transaction.trace.find(event => event.phase === 'commit');
  assert.ok(begin && commit, 'Transaction must have begin and commit evidence.');

  return { nodeId: begin.nodeId, begin: Date.parse(begin.time), commit: Date.parse(commit.time) };
}

function verifyOverlap(first, second) {
  const a = interval(first);
  const b = interval(second);
  assert.ok(Math.max(a.begin, b.begin) < Math.min(a.commit, b.commit), 'Database transaction intervals must overlap.');

  return { first: a, second: b };
}

function snapshot(status, id) {
  return status.nodes.map(node => ({
    nodeId: node.nodeId, available: node.available, error: node.error,
    record: node.record, version: node.version,
    logs: node.logs?.filter(log => Number(log.record_id) === id),
  }));
}

function consistent(status, home, cancelledStatus, deleted) {
  if (!status.nodes.every(node => node.available)) return false;
  const central = status.nodes[0];
  const shard = status.nodes[home];
  const other = status.nodes[home === 1 ? 2 : 1];

  if (other.record !== null || other.version !== null) return false;
  if (JSON.stringify(central.record) !== JSON.stringify(shard.record) ||
      JSON.stringify(central.version) !== JSON.stringify(shard.version)) return false;
  if (deleted) return central.record === null && Number(central.version?.is_deleted) === 1;

  return central.record && Number(central.record['Service:Completely cancelled']) === cancelledStatus &&
  Number(central.version?.is_deleted) === 0;
}

export async function runExperimentCases(request, onResult = () => {}) {
  const results = [];
  const firstId = -2000000000 + randomInt(100000000);

  async function failNode(nodeId, offline) {
    await Promise.all([0, 1, 2].map(app => request(app, 'POST', `/system/nodes/${nodeId}/failure`, { offline })));
  }

  async function restoreAll() {
    for (const nodeId of [0, 1, 2]) await failNode(nodeId, false);
  }

  async function settle(id, home, cancelledStatus, deleted = false, automatic = false) {
    let status;

    for (let attempt = 0; attempt < 100; attempt++) {
      if (!automatic) await request(0, 'POST', '/system/recover', {});
      status = await request(0, 'GET', `/system/status?recordId=${id}`);
      const pending = status.nodes.some(node => node.logs?.some(log => Number(log.record_id) === id && log.status === 'pending'));

      if (!pending && consistent(status, home, cancelledStatus, deleted)) return status;
      await delay(100);
    }
    assert.fail(`Copies did not converge: ${JSON.stringify(snapshot(status, id))}`);
  }

  for (const [caseId, name] of cases) {
    for (let repetition = 1; repetition <= 3; repetition++) {
      const id = firstId + results.length;
      const company = repetition === 2 ? 'Arriva' : 'NS';
      const home = company === 'NS' ? 1 : 2;
      const run = { caseId, name, repetition, id, company, startedAt: new Date().toISOString(), transactions: [] };
      let ownsFixture = false;

      async function transaction(nodeId, operation, cancelledStatus, holdMs = 250) {
        const response = await request(nodeId, 'POST', '/system/transactions', {
          operation, id, company, cancelledStatus, holdMs,
        });
        run.transactions.push({ appNodeId: nodeId, ...response });

        return response;
      }

      try {
        await restoreAll();
        const before = await request(0, 'GET', `/system/status?recordId=${id}`);
        assert.ok(before.nodes.every(node => node.available && node.record === null && node.version === null), 'Test ID must be unused on all three databases.');
        ownsFixture = true;
        await request(0, 'POST', '/records', { id, type: 'Test', company, number: 999, cancelledStatus: 0 });
        await settle(id, home, 0);

        if (caseId === 'C1') {
          const [a, b] = await Promise.all([transaction(0, 'read'), transaction(home, 'read')]);
          run.overlap = verifyOverlap(a, b);
          assert.equal(a.result.nodeId, 0);
          assert.equal(b.result.nodeId, home);
          assert.deepEqual(a.result.record, b.result.record);
          run.after = snapshot(await settle(id, home, 0), id);
        }

        if (caseId === 'C2') {
          const write = transaction(0, 'update', 1, 500);
          await delay(40);
          const read = transaction(home, 'read', undefined, 150);
          const [a, b] = await Promise.all([write, read]);
          run.overlap = verifyOverlap(a, b);
          assert.ok([0, 1].includes(Number(b.result.record['Service:Completely cancelled'])));
          run.after = snapshot(await settle(id, home, 1), id);
        }

        if (caseId === 'C3') {
          const [a, b] = await Promise.all([transaction(0, 'update', 1), transaction(home, 'update', 0)]);
          run.overlap = verifyOverlap(a, b);
          assert.equal(a.result.replication.sourceNodeId, 0);
          assert.equal(b.result.replication.sourceNodeId, home);
          const av = BigInt(a.result.replication.version);
          const bv = BigInt(b.result.replication.version);
          const expected = av > bv ? 1 : 0;
          run.expectedWinner = expected === 1 ? 0 : home;
          run.after = snapshot(await settle(id, home, expected), id);
        }

        if (caseId.startsWith('F')) {
          const failedNode = ['F1', 'F2'].includes(caseId) ? 0 : home;
          const sourceNode = failedNode === 0 ? home : 0;
          await failNode(failedNode, true);
          const [write, read] = await Promise.all([
            transaction(sourceNode, 'update', 1), transaction(sourceNode, 'read'),
          ]);
          run.overlap = verifyOverlap(write, read);
          assert.equal(write.result.replication.status, 'pending');
          assert.equal(write.result.replication.sourceNodeId, sourceNode);
          let expected = 1;

          if (['F2', 'F4'].includes(caseId)) {
            await transaction(sourceNode, 'update', 0, 0);
            expected = 0;
          }
          const during = await request(sourceNode, 'GET', `/system/status?recordId=${id}`);
          run.duringFailure = snapshot(during, id);
          assert.equal(during.nodes[failedNode].available, false);
          assert.equal(Number(during.nodes[sourceNode].record['Service:Completely cancelled']), expected);
          const pending = during.nodes[sourceNode].logs.filter(log => Number(log.record_id) === id && log.status === 'pending');
          assert.ok(pending.length >= (['F2', 'F4'].includes(caseId) ? 2 : 1));
          await failNode(failedNode, false);
          const automatic = ['F2', 'F4'].includes(caseId);
          run.recoveryMethod = automatic ? 'Background worker; no manual recovery request' : 'Manual recovery request';
          const restoredAt = Date.now();
          run.after = snapshot(await settle(id, home, expected, false, automatic), id);
          run.recoveryMs = Date.now() - restoredAt;
        }
        run.passed = true;

      } catch (error) {
        run.passed = false;
        run.error = error.message;

      } finally {
        try {
          await restoreAll();
          if (ownsFixture) {
            await request(0, 'POST', '/system/recover', {});
            const status = await request(0, 'GET', `/system/status?recordId=${id}`);
            const existing = status.nodes.find(node => node.available && node.record?.['Service:Company'] === company);

            if (existing) await request(existing.nodeId, 'DELETE', `/records/${id}?${new URLSearchParams({ company })}`);
            const hasVersion = status.nodes.some(node => node.version !== null && node.version !== undefined);

            if (existing || hasVersion) await settle(id, home, undefined, true);
          }
          run.cleanup = 'Test row removed; replication logs, receipts, and deletion markers retained.';

        } catch (error) {
          run.passed = false;
          run.cleanupError = error.message;
        }
      }

      run.finishedAt = new Date().toISOString();
      results.push(run);
      await onResult(run, results);
    }
  }
  return results;
}
