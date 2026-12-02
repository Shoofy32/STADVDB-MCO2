import pools from '../db/pools.js';
import { replicateWrite } from './recordService.js';

let activePasses = 0;
let lastRun = null;

export function getRecoveryStatus() {
  return { running: activePasses > 0, lastRun };
}

export async function recoverPendingWrites() {
  const result = { applied: 0, errors: [] };
  activePasses++;

  try {
    for (let sourceNodeId = 0; sourceNodeId < pools.length; sourceNodeId++) {
      const targetNodeIds = sourceNodeId === 0 ? [1, 2] : [0];

      for (const targetNodeId of targetNodeIds) {
        try {
          // cap each queue so a big backlog doesnt hold up the other queues
          for (let count = 0; count < 100; count++) {
            const [rows] = await pools[sourceNodeId].execute(
              "SELECT operation_id, source_node, target_node, record_id, operation, payload FROM replication_log WHERE target_node = ? AND status = 'pending' ORDER BY log_id LIMIT 1",
              [targetNodeId],
            );

            if (rows.length === 0) break;

            const row = rows[0];
            const entry = {
              operationId: row.operation_id,
              sourceNodeId: row.source_node,
              targetNodeId: row.target_node,
              recordId: row.record_id,
              operation: row.operation,
              data: typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload,
            };
            if (entry.sourceNodeId !== sourceNodeId || entry.targetNodeId !== targetNodeId) {
              throw new Error('Replication entry has incorrect source or target metadata.');
            }
            if (!await replicateWrite(entry)) break;
            result.applied++;
          }

        } catch (error) {
          // stop this queue if it fails, let the other shard keep recovering
          result.errors.push({ sourceNodeId, targetNodeId, message: error.code || error.message });
        }
      }
    }

    return result;

  } finally {
    activePasses--;
    lastRun = { finishedAt: new Date().toISOString(), ...result };
  }
}

export function startRecoveryWorker() {
  let running = false;
  let stopped = false;

  async function recover() {
    if (running || stopped) return;
    running = true;
    try {
      const result = await recoverPendingWrites();

      for (const error of result.errors) {
        console.error(`Recovery ${error.sourceNodeId} -> ${error.targetNodeId}: ${error.message}`);
      }

    } catch (error) {
      console.error('Recovery failed.', error);

    } finally {
      running = false;
    }
  }

  const timer = setInterval(recover, 5000);
  timer.unref();
  recover();

  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
