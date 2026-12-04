import pools from './pools.js';
import { isConnectionError } from './connectionErrors.js';

export async function runTransaction(nodeId, operation, readOnly = false) {
  let connection;
  let transactionStarted = false;
  let commitStarted = false;

  try {
    connection = await pools[nodeId].getConnection();
    await connection.execute(`SET TRANSACTION ISOLATION LEVEL ${process.env.TX_ISOLATION || 'READ COMMITTED'}`);
    await connection.beginTransaction();
    transactionStarted = true;
    const result = await operation(connection);
    commitStarted = true;
    await connection.commit();

    return result;

  } catch (error) {
    if (connection && transactionStarted) {
      try {
        await connection.rollback();

      } catch (rollbackError) {
        // keep the original error if rollback fails too
      }
    }

    if (commitStarted && !readOnly && isConnectionError(error)) {
      const uncertainError = new Error('The database connection was lost during commit.', { cause: error });
      uncertainError.code = 'WRITE_UNCERTAIN';
      throw uncertainError;
    }
    throw error;

  } finally {
    if (connection) connection.release();
  }
}
