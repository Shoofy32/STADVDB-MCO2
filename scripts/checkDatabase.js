import pools from '../app/db/pools.js';
import { getHomeNodeId } from '../app/sharding/router.js';

const expectedColumns = {
  'Service:RDT-ID': /^int(?:\(\d+\))?$/i,
  'Service:Type': /^varchar\(20\)$/i,
  'Service:Company': /^varchar\(20\)$/i,
  'Service:Train number': /^int(?:\(\d+\))?$/i,
  'Service:Completely cancelled': /^tinyint\(1\)$/i,
};
const companyCounts = [];

function reportError(message) {
  console.error(message);
  process.exitCode = 1;
}

try {
  for (let nodeId = 0; nodeId < pools.length; nodeId++) {
    try {
      const [columns] = await pools[nodeId].query('SHOW COLUMNS FROM railway');

      if (columns.length !== Object.keys(expectedColumns).length ||
          columns.some(column => !expectedColumns[column.Field]?.test(column.Type)) ||
          columns.find(column => column.Field === 'Service:RDT-ID')?.Key !== 'PRI' ||
          columns.some(column => column.Field !== 'Service:RDT-ID' && column.Key === 'PRI')) {
        reportError(`Node ${nodeId}: railway schema does not match the expected five columns and primary key.`);
      }

      const [tables] = await pools[nodeId].execute(
        'SELECT TABLE_NAME, ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (?, ?, ?, ?)',
        ['railway', 'replication_log', 'replication_receipts', 'record_versions'],
      );

      for (const name of ['railway', 'replication_log', 'replication_receipts', 'record_versions']) {
        const table = tables.find(table => table.TABLE_NAME === name);

        if (table?.ENGINE?.toUpperCase() !== 'INNODB') {
          reportError(`Node ${nodeId}: ${name} is missing or does not use InnoDB. Run db:setup and check existing table engines.`);
        }
      }

      const [rows] = await pools[nodeId].query(
        'SELECT `Service:Company` AS company, COUNT(*) AS count FROM railway GROUP BY `Service:Company`',
      );

      companyCounts[nodeId] = new Map();
      for (const row of rows) {
        companyCounts[nodeId].set(row.company, Number(row.count));
        const homeNodeId = getHomeNodeId(row.company);

        if (row.company !== row.company.trim()) {
          reportError(`Node ${nodeId}: company has extra whitespace: ${row.company}`);
        }
        if (nodeId !== 0 && nodeId !== homeNodeId) {
          reportError(`Node ${nodeId}: ${row.company} records belong on node ${homeNodeId}.`);
        }
      }
      console.log(`Node ${nodeId}: connected. Company counts:`);
      console.table(rows);

    } catch (error) {
      companyCounts[nodeId] = null;
      reportError(`Node ${nodeId}: check failed (${error.code || error.message}).`);
    }
  }

  if (companyCounts.length === pools.length && companyCounts.every(counts => counts)) {
    const companies = new Set(companyCounts.flatMap(counts => [...counts.keys()]));

    if (companies.size === 0) reportError('All railway tables are empty. Dataset checks require data.');
    for (const company of companies) {
      const centralCount = companyCounts[0].get(company) || 0;
      const shardCount = companyCounts[getHomeNodeId(company)].get(company) || 0;

      if (centralCount !== shardCount) {
        reportError(`${company}: central has ${centralCount} rows; its shard has ${shardCount}.`);
      }
    }
  }

  if (!process.exitCode) {
    console.log('Schema and company count checks passed. Record IDs and field values were not compared.');
  }

} finally {
  const results = await Promise.allSettled(pools.map(pool => pool.end()));

  if (results.some(result => result.status === 'rejected')) {
    reportError('Could not close all database connections.');
  }
}
