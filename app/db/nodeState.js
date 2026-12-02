const offlineNodes = new Set();

export function setNodeOffline(nodeId, offline) {
  if (!Number.isInteger(nodeId) || nodeId < 0 || nodeId > 2 || typeof offline !== 'boolean') {
    throw new Error('A node ID from 0 to 2 and a boolean offline value are required.');
  }
  if (offline) offlineNodes.add(nodeId);
  else offlineNodes.delete(nodeId);
}

export function isNodeOffline(nodeId) {
  return offlineNodes.has(nodeId);
}

function checkNode(nodeId) {
  if (isNodeOffline(nodeId)) {
    const error = new Error(`Node ${nodeId} is unavailable in this app's failure simulation.`);
    error.code = 'ECONNREFUSED';
    throw error;
  }
}

export function withFailureSimulation(pool, nodeId) {
  return {
    async execute(...args) {
      checkNode(nodeId);

      return pool.execute(...args);
    },
    async query(...args) {
      checkNode(nodeId);

      return pool.query(...args);
    },
    async getConnection() {
      checkNode(nodeId);
      const connection = await pool.getConnection();

      return {
        async execute(...args) { checkNode(nodeId); return connection.execute(...args); },
        async query(...args) { checkNode(nodeId); return connection.query(...args); },
        async beginTransaction() { checkNode(nodeId); return connection.beginTransaction(); },
        async commit() { checkNode(nodeId); return connection.commit(); },
        // cleanup should still work if a failure is simulated mid-transaction
        async rollback() { return connection.rollback(); },
        release() { connection.release(); },
      };
    },
    async end() { return pool.end(); },
  };
}
