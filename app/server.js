import config from './config.js';
import app from './app.js';
import pools from './db/pools.js';
import { startRecoveryWorker } from './services/recoveryService.js';

let stopRecovery;
const server = app.listen(config.PORT, config.HOST, () => {
  console.log(`Server running on port ${server.address().port} (node ${config.NODE_ID || 0})`);
  stopRecovery = startRecoveryWorker();
  if (process.send) process.send({ port: server.address().port });
});

let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  if (stopRecovery) stopRecovery();
  server.close(async () => {
    await Promise.allSettled(pools.map(pool => pool.end()));
    process.exit(0);
  });
}

process.on('SIGINT', stop);
process.on('SIGTERM', stop);
process.on('message', message => { if (message === 'stop') stop(); });
