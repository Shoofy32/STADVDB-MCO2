import { Router } from 'express';
import config from '../config.js';
import { getSystemStatus } from '../services/statusService.js';
import { recoverPendingWrites } from '../services/recoveryService.js';
import { setNodeOffline } from '../db/nodeState.js';
import { getHomeNodeId } from '../sharding/router.js';
import { readRecord, updateRecord, deleteRecord } from '../services/recordService.js';

const router = Router();

router.get('/status', async (req, res, next) => {
  try {
    const recordId = req.query.recordId;

    if (recordId !== undefined && (typeof recordId !== 'string' || !/^-?\d+$/.test(recordId) ||
        Number(recordId) < -2147483648 || Number(recordId) > 2147483647)) {
      return res.status(400).json({ error: 'Record ID must fit a MySQL INT column.' });
    }
    res.set('Cache-Control', 'no-store');
    res.json(await getSystemStatus(recordId));

  } catch (error) {
    next(error);
  }
});

// status is public, demo controls need to be enabled first
router.use((req, res, next) => {
  if (!config.ENABLE_FAILURE_SIMULATION) {
    return res.status(403).json({ error: 'Demonstration controls are disabled.' });
  }
  if (!config.DEMO_TOKEN || req.get('X-Demo-Token') !== config.DEMO_TOKEN) {
    return res.status(403).json({ error: 'A valid demo access key is required.' });
  }
  next();
});

router.post('/nodes/:nodeId/failure', (req, res) => {
  if (!['0', '1', '2'].includes(req.params.nodeId) || typeof req.body?.offline !== 'boolean') {
    return res.status(400).json({ error: 'Choose a node from 0 to 2 and a boolean offline value.' });
  }
  setNodeOffline(Number(req.params.nodeId), req.body.offline);
  res.json({ nodeId: Number(req.params.nodeId), offline: req.body.offline });
});

router.post('/recover', async (req, res, next) => {
  try {
    res.json(await recoverPendingWrites());

  } catch (error) {
    next(error);
  }
});

router.post('/transactions', async (req, res, next) => {
  try {
    const { operation, id, company, cancelledStatus, holdMs = 0 } = req.body || {};

    if (!['read', 'update', 'delete'].includes(operation) ||
        !['string', 'number'].includes(typeof id) || !/^-?\d+$/.test(String(id)) ||
        Number(id) < -2147483648 || Number(id) > 2147483647 ||
        typeof company !== 'string' || !company.trim() ||
        !Number.isInteger(holdMs) || holdMs < 0 || holdMs > 2000 ||
        (operation === 'update' && ![0, 1, '0', '1'].includes(cancelledStatus))) {
      return res.status(400).json({ error: 'Provide a valid operation, record ID, company, cancellation status, and holdMs from 0 to 2000.' });
    }
    try {
      getHomeNodeId(company);

    } catch (error) {
      return res.status(400).json({ error: 'Company must match a configured train company.' });
    }
    const trace = [];
    const options = { holdMs, trace };
    const startedAt = new Date().toISOString();
    let result;

    if (operation === 'read') result = await readRecord(id, company.trim(), options);
    if (operation === 'update') result = await updateRecord(id, cancelledStatus, company.trim(), options);
    if (operation === 'delete') result = await deleteRecord(id, company.trim(), options);
    res.json({ operation, startedAt, finishedAt: new Date().toISOString(), result, trace });

  } catch (error) {
    next(error);
  }
});

export default router;
