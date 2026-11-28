//CRUD logic here

import pools from '../db/pools.js';
import { getReadNodeIds, getWriteNodeIds } from '../sharding/router.js';

const isolationLevel = 'SET TRANSACTION ISOLATION LEVEL READ COMMITTED';

async function startTransaction(nodeId) {
    let connection = await pools[nodeId].getConnection();
    await connection.execute(isolationLevel);
    await connection.beginTransaction();
    return connection;
}

export async function getRecord(id, company) {
  for (const nodeId of getReadNodeIds(company)) {
    const [rows] = await pools[nodeId].execute(
      'SELECT * FROM railway WHERE \`Service:RDT-ID\` = ?',
      [id],
    );

    if (rows.length > 0) return rows[0];
  }
  return null;
}

export async function createRecord({ id, type, company, number, cancelledStatus }) {
  for (const nodeId of getWriteNodeIds(company)) {
    let connection;
    try {
        connection = await startTransaction(nodeId);
        await connection.execute(
        'INSERT INTO railway (`Service:RDT-ID`, `Service:Type`, `Service:Company`, `Service:Train number`, `Service:Completely cancelled`) VALUES (?, ?, ?, ?, ?)',
        [id, type, company, number, cancelledStatus],);
        await connection.commit();
    } catch (error) {
        await connection.rollback();
        throw new Error (error);
    } finally{
        connection.release();
    }
  }
  return { id, type, company, number, cancelledStatus };
}

export async function updateRecord(id, cancelledStatus, company) {
  for (const nodeId of getWriteNodeIds(company)) {
    let connection;
    try {
        connection = await startTransaction(nodeId);
        const [result] = await connection.execute(
            'UPDATE railway SET `Service:Completely cancelled` = ? WHERE `Service:RDT-ID` = ?',
            [cancelledStatus, id],);
        if (result.affectedRows === 0){
            throw new Error ("Row does not exist");
        }
        await connection.commit();
    } catch (error) {
        await connection.rollback();
        throw new Error (error);
    } finally{
        connection.release();
    }
  }
  return getRecord(id, company);
}

export async function deleteRecord(id, company) {
  for (const nodeId of getWriteNodeIds(company)) {
    let connection;
    try {
        connection = await startTransaction(nodeId);
        const [result] = await connection.execute(
            'DELETE FROM railway WHERE `Service:RDT-ID` = ?',
            [id],
        );
        if (result.affectedRows === 0){
            throw new Error ("Row does not exist");
        }
        await connection.commit();
    } catch (error) {
        await connection.rollback();
        throw new Error (error);
    } finally{
        connection.release();
    }
  }
}

