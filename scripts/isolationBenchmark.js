import { fork } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import dotenv from 'dotenv';

dotenv.config({ path: fileURLToPath(new URL('../.env.test', import.meta.url)) });
if (!process.env.DB_NAME?.endsWith('_test')) {
  console.error('DB_NAME must end in _test');
  process.exit(1);
}

const levels = ['READ UNCOMMITTED', 'READ COMMITTED', 'REPEATABLE READ', 'SERIALIZABLE'];
const clients = Number(process.env.BENCH_CLIENTS || 24);
const seconds = Number(process.env.BENCH_SECONDS || 15);
const repetitions = Number(process.env.BENCH_REPS || 3);
const token = randomBytes(24).toString('hex');
let errorCodes = {};
const report = { startedAt: new Date().toISOString(), clients, seconds, repetitions, levels: [] };

function startNode(nodeId, isolation) {
  const child = fork(fileURLToPath(new URL('../app/server.js', import.meta.url)), [], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    env: { ...process.env, NODE_ID: String(nodeId), PORT: '0', HOST: '127.0.0.1', ENABLE_FAILURE_SIMULATION: 'true', DEMO_TOKEN: token, TX_ISOLATION: isolation },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  child.stderr.on('data', chunk => {
    for (const code of String(chunk).match(/ER_[A-Z_]+/g) || []) errorCodes[code] = (errorCodes[code] || 0) + 1;
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`node ${nodeId} did not start`)), 15000);
    child.once('message', message => { clearTimeout(timer); resolve({ child, url: `http://127.0.0.1:${message.port}` }); });
  });
}

async function stopAll(nodes) {
  for (const { child } of nodes) if (child.connected) child.send('stop');
  await Promise.all(nodes.map(({ child }) => new Promise(resolve => {
    if (child.exitCode !== null) return resolve();
    const timer = setTimeout(() => { child.kill(); resolve(); }, 5000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
  })));
}

function makeRequest(nodes) {
  return async (nodeId, method, path, body) => {
    const response = await fetch(`${nodes[nodeId].url}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Demo-Token': token },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
    const text = await response.text();
    const data = text ? JSON.parse(text) : null;
    if (!response.ok) throw new Error(data?.error || String(response.status));
    return data;
  };
}

async function waitConverged(request, records) {
  for (let attempt = 0; attempt < 200; attempt++) {
    await request(0, 'POST', '/system/recover', {});
    let ok = true;
    for (const { id, home } of records) {
      const status = await request(0, 'GET', `/system/status?recordId=${id}`);
      const pending = status.nodes.some(node => node.logs?.some(log => Number(log.record_id) === id && log.status === 'pending'));
      const a = status.nodes[0];
      const b = status.nodes[home];
      const same = JSON.stringify(a.record) === JSON.stringify(b.record) && String(a.version) === String(b.version);
      if (pending || !same) { ok = false; break; }
    }
    if (ok) return true;
    await delay(100);
  }
  return false;
}

async function dirtyReadProbe(request, record) {
  const write = request(0, 'POST', '/system/transactions', { operation: 'update', id: record.id, company: record.company, cancelledStatus: 1, holdMs: 500 });
  await delay(40);
  const readStart = Date.now();
  const read = await request(0, 'POST', '/system/transactions', { operation: 'read', id: record.id, company: record.company, holdMs: 1 });
  const readMs = Date.now() - readStart;
  const w = await write;
  const seen = Number(read.result.record['Service:Completely cancelled']);
  const readAt = new Date(read.trace.find(t => t.phase === 'read').time);
  const writerCommitAt = new Date(w.trace.find(t => t.phase === 'commit').time);
  const readBeforeCommit = readAt < writerCommitAt;
  await request(0, 'POST', '/system/transactions', { operation: 'update', id: record.id, company: record.company, cancelledStatus: 0, holdMs: 0 });
  return { seen, readMs, readBeforeCommit, dirty: seen === 1 && readBeforeCommit };
}

async function workload(request, records) {
  const end = Date.now() + seconds * 1000;
  const stats = { reads: 0, writes: 0, errors: 0, errorKinds: {}, latencies: [] };
  async function client() {
    while (Date.now() < end) {
      const record = records[Math.floor(Math.random() * records.length)];
      const nodeId = Math.floor(Math.random() * 3);
      const isWrite = Math.random() < 0.5;
      const body = isWrite
        ? { operation: 'update', id: record.id, company: record.company, cancelledStatus: Math.round(Math.random()), holdMs: 20 }
        : { operation: 'read', id: record.id, company: record.company, holdMs: 20 };
      const started = Date.now();
      try {
        await request(nodeId, 'POST', '/system/transactions', body);
        stats.latencies.push(Date.now() - started);
        if (isWrite) stats.writes++; else stats.reads++;
      } catch (error) {
        stats.errors++;
        const kind = /deadlock/i.test(error.message) ? 'deadlock' : /lock wait/i.test(error.message) ? 'lock wait timeout' : error.message.slice(0, 60);
        stats.errorKinds[kind] = (stats.errorKinds[kind] || 0) + 1;
      }
    }
  }
  await Promise.all(Array.from({ length: clients }, client));
  const sorted = stats.latencies.sort((a, b) => a - b);
  return {
    committed: stats.reads + stats.writes,
    reads: stats.reads,
    writes: stats.writes,
    throughputPerSec: Number(((stats.reads + stats.writes) / seconds).toFixed(1)),
    errors: stats.errors,
    errorKinds: stats.errorKinds,
    meanLatencyMs: Number((sorted.reduce((s, x) => s + x, 0) / Math.max(sorted.length, 1)).toFixed(1)),
    p95LatencyMs: sorted[Math.floor(sorted.length * 0.95)] ?? null,
  };
}

let nextId = 970000;
for (const isolation of levels) {
  const nodes = [];
  for (const nodeId of [0, 1, 2]) nodes.push(await startNode(nodeId, isolation));
  const request = makeRequest(nodes);
  const entry = { isolation, runs: [] };
  try {
    for (let rep = 1; rep <= repetitions; rep++) {
      const records = [];
      for (let i = 0; i < 10; i++) {
        const company = i % 2 === 0 ? 'NS' : 'Arriva';
        const record = { id: nextId++, company, home: company === 'NS' ? 1 : 2 };
        await request(0, 'POST', '/records', { id: record.id, type: 'Bench', company, number: 999, cancelledStatus: 0 });
        records.push(record);
      }
      await waitConverged(request, records);
      const probes = [];
      for (const record of records.slice(0, 3)) probes.push(await dirtyReadProbe(request, record));
      await waitConverged(request, records);
      errorCodes = {};
      const load = await workload(request, records);
      const converged = await waitConverged(request, records);
      const run = { rep, dirtyReads: probes.filter(p => p.dirty).length, probes, ...load, converged, serverErrorCodes: errorCodes };
      errorCodes = {};
      entry.runs.push(run);
      console.log(`${isolation} rep ${rep}: ${load.throughputPerSec}/s, errors ${load.errors}, dirty ${run.dirtyReads}/3, mean ${load.meanLatencyMs} ms, converged ${converged}`);
      for (const record of records) {
        try { await request(0, 'DELETE', `/records/${record.id}?company=${record.company}`); } catch {}
      }
      await waitConverged(request, []);
    }
  } finally {
    await stopAll(nodes);
  }
  report.levels.push(entry);
}
report.finishedAt = new Date().toISOString();
await mkdir(new URL('../results/', import.meta.url), { recursive: true });
const out = new URL(`../results/isolation-${report.startedAt.replaceAll(':', '-')}.json`, import.meta.url);
await writeFile(out, JSON.stringify(report, null, 2));
console.log(fileURLToPath(out));
