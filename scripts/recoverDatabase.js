import pools from '../app/db/pools.js';
import { recoverPendingWrites } from '../app/services/recoveryService.js';

try {
  const result = await recoverPendingWrites();
  console.log(`Delivered ${result.applied} pending operations (up to 100 per queue this run).`);
  for (const error of result.errors) {
    console.error(`Node ${error.sourceNodeId} -> ${error.targetNodeId}: ${error.message}`);
  }
  if (result.errors.length > 0) process.exitCode = 1;

} catch (error) {
  console.error('Recovery failed.', error);
  process.exitCode = 1;

} finally {
  const results = await Promise.allSettled(pools.map(pool => pool.end()));

  if (results.some(result => result.status === 'rejected')) {
    console.error('Could not close all database connections.');
    process.exitCode = 1;
  }
}
