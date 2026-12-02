import { readFile } from 'node:fs/promises';
import pools from '../app/db/pools.js';

try {
  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  const replication = await readFile(new URL('./replication.sql', import.meta.url), 'utf8');
  const statements = [schema, ...replication.split(';').filter(statement => statement.trim())];

  for (let nodeId = 0; nodeId < pools.length; nodeId++) {
    try {
      for (const statement of statements) {
        await pools[nodeId].query(statement);
      }
      const [tables] = await pools[nodeId].execute(
        'SELECT TABLE_NAME, ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (?, ?, ?, ?)',
        ['railway', 'replication_log', 'replication_receipts', 'record_versions'],
      );

      for (const name of ['railway', 'replication_log', 'replication_receipts', 'record_versions']) {
        const table = tables.find(table => table.TABLE_NAME === name);

        if (table?.ENGINE?.toUpperCase() !== 'INNODB') {
          throw new Error(`${name} must use InnoDB; the existing table was not altered.`);
        }
      }
      console.log(`Node ${nodeId}: schema setup completed. Existing tables were left unchanged.`);

    } catch (error) {
      console.error(`Node ${nodeId}: schema setup failed (${error.code || error.message}).`);
      process.exitCode = 1;
    }
  }

} catch (error) {
  console.error('Could not read the schema file.', error);
  process.exitCode = 1;

} finally {
  const results = await Promise.allSettled(pools.map(pool => pool.end()));

  if (results.some(result => result.status === 'rejected')) {
    console.error('Could not close all database connections.');
    process.exitCode = 1;
  }
}
