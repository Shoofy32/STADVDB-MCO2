import { fork } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { runExperimentCases } from './experimentCases.js';

if (!process.argv.includes('--run')) {
  console.log('Run the 7 required cases 3 times against three real database instances:');
  console.log('1. Copy .env.test.example to .env.test and adjust the test database settings.');
  console.log('2. Start three MySQL-compatible database instances using the addresses and ports in .env.test.');
  console.log('3. Run: npm run test:setup');
  console.log('4. Run: npm test');
  console.log('For a manual demonstration afterward: npm run test:serve, then open http://127.0.0.1:3000/.');
  console.log('Use the /system API endpoints or database queries to inspect replication and recovery.');
  console.log('Only databases ending in _test are accepted. Synthetic test rows are removed afterward; recovery metadata is retained.');
  process.exit(0);
}

const loaded = dotenv.config({ path: fileURLToPath(new URL('../.env.test', import.meta.url)) });

if (loaded.error || !process.env.DB_NAME?.endsWith('_test')) {
  console.error('A .env.test file with DB_NAME ending in _test is required. No tests were started.');
  process.exit(1);
}

const token = randomBytes(24).toString('hex');
const children = [];
const urls = [];
const outputFile = new URL(`../results/integration-${new Date().toISOString().replaceAll(':', '-')}.json`, import.meta.url);
const report = {
  mode: 'real-database HTTP integration',
  database: process.env.DB_NAME,
  startedAt: new Date().toISOString(),
  isolation: process.env.TX_ISOLATION || 'READ COMMITTED for write transactions and held demonstration reads',
  consistency: 'Eventual convergence using per-record counters; higher node ID wins equal counters. Not globally serializable.',
  faultModel: 'Application-level simulated connection failure, applied to all three app instances; databases and VMs remain running.',
  results: [],
};

async function save() {
  await mkdir(new URL('../results/', import.meta.url), { recursive: true });
  await writeFile(outputFile, JSON.stringify(report, null, 2));
}

async function startNode(nodeId) {
  const child = fork(fileURLToPath(new URL('../app/server.js', import.meta.url)), [], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    env: { ...process.env, NODE_ID: String(nodeId), PORT: '0', HOST: '127.0.0.1', ENABLE_FAILURE_SIMULATION: 'true', DEMO_TOKEN: token },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    windowsHide: true,
  });
  children.push(child);
  let output = '';
  child.stdout.on('data', chunk => { output = (output + chunk).slice(-4000); });
  child.stderr.on('data', chunk => { output = (output + chunk).slice(-4000); });

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`App node ${nodeId} did not start. ${output}`)), 15000);
    child.once('message', message => { clearTimeout(timer); resolve(`http://127.0.0.1:${message.port}`); });
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`App node ${nodeId} exited (${code}). ${output}`)); });
  });
}

async function request(nodeId, method, path, body) {
  const response = await fetch(`${urls[nodeId]}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Demo-Token': token },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;

  if (!response.ok) throw new Error(`Node ${nodeId}: ${data?.error || response.status}`);

  return data;
}

try {
  for (const nodeId of [0, 1, 2]) urls.push(await startNode(nodeId));
  const status = await request(0, 'GET', '/system/status');
  report.databaseServers = status.nodes.map(node => ({ nodeId: node.nodeId, databaseVersion: node.databaseVersion }));
  if (!status.nodes.every(node => node.available)) throw new Error('All three test databases must be available with the current schema before experiments start.');
  // old pending writes would affect the order, so start with a clear queue
  if (status.nodes.some(node => node.pending > 0)) throw new Error('Resolve existing pending test-database logs before starting a new experiment run.');
  await runExperimentCases(request, async (run, results) => {
    report.results = results;
    console.log(`${run.caseId} / ${run.repetition}: ${run.passed ? 'PASS' : 'FAIL'}${run.error ? ` - ${run.error}` : ''}`);
    await save();
  });
  report.passed = report.results.filter(run => run.passed).length;
  report.failed = report.results.length - report.passed;
  if (report.failed > 0) process.exitCode = 1;

} catch (error) {
  report.error = error.message;
  process.exitCode = 1;
  console.error(error.message);

} finally {
  for (const child of children) {
    if (child.connected) child.send('stop');
  }
  await Promise.all(children.map(child => new Promise(resolve => {
    if (child.exitCode !== null) return resolve();
    const timer = setTimeout(() => { child.kill(); resolve(); }, 5000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
  })));
  report.finishedAt = new Date().toISOString();
  await save();
  console.log(`Results: ${fileURLToPath(outputFile)}`);
}
