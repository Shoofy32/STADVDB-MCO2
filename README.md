# STADVDB MCO2
---
Use Node.js 22.15 or newer. Run commands from this folder.

Download all needed packages
npm install

Copy .env.example to .env and fill in the database credentials, database name,
and the host and port for each node using the team setup details. Set PORT to
the website port (for example, 3000) and NODE_ID to 0, 1, or 2 for that app instance.
Node 0 is central, node 1 holds NS, and node 2 holds the other configured companies.
Keep real credentials in .env, not in the source code or example files.

The three databases must already exist and be running. Create the required tables:
npm run db:setup

This creates railway, replication_log, replication_receipts, and
record_versions on all three databases. Existing tables and records are left
unchanged. It does not import or shard the dataset: central needs all rows,
node 1 needs NS rows, and node 2 needs the other configured companies.

Run server
npm start

Open http://localhost:3000 (or the port set in .env).
Writes are replicated immediately when possible; pending deliveries are retried
every five seconds. Copies can temporarily differ during failure and recovery.

Run the required tests using separate test databases. Copy .env.test.example
to .env.test and adjust its settings. DB_NAME must end in _test.

Once the three test databases are ready:
npm run test:setup

Stop any manually running app connected to those test databases, then run:
npm test

This runs the seven required cases three times each and saves results in
results/. To use the normal website with the test databases instead:
npm run test:serve

To compare the four isolation levels on the test databases, run:
npm run test:isolation

This restarts the three app instances once per level (set through TX_ISOLATION)
and saves throughput, deadlock and dirty-read results in results/.
