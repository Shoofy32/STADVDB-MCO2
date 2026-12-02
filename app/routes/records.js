//CRUD routes here

import { Router } from 'express';
import * as recordService from '../services/recordService.js';
import { getHomeNodeId } from '../sharding/router.js';

const router = Router();

function invalidInput(message) {
  const error = new Error(message);
  error.code = 'INVALID_INPUT';
  throw error;
}

function validateInteger(value, name) {
  if ((typeof value !== 'string' && typeof value !== 'number') ||
      !/^-?\d+$/.test(String(value))) {
    invalidInput(`${name} must be an integer.`);
  }

  const number = Number(value);

  if (!Number.isInteger(number) || number < -2147483648 || number > 2147483647) {
    invalidInput(`${name} must fit a MySQL INT column.`);
  }
}

function validateCompany(company) {
  if (typeof company !== 'string' || !company.trim()) {
    invalidInput('Company is required.');
  }

  try {
    getHomeNodeId(company);

  } catch (error) {
    invalidInput('Company must match a configured train company.');
  }
}

function validateCancelledStatus(value) {
  if (![0, 1, '0', '1'].includes(value)) {
    invalidInput('Cancellation status must be 0 or 1.');
  }
}

router.get('/:id', async (req, res, next) => {
  try {
    validateInteger(req.params.id, 'Record ID');
    validateCompany(req.query.company);
    const { record, nodeId } = await recordService.readRecord(
      req.params.id,
      req.query.company.trim(),
    );

    if (nodeId !== null) res.set('X-Read-Node', String(nodeId));
    if (!record) return res.status(404).json({ error: 'Record not found.' });
    res.json(record);

  } catch (error) {
    next(error);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const { id, type, company, number, cancelledStatus } = req.body || {};
    validateInteger(id, 'Record ID');
    validateCompany(company);
    validateInteger(number, 'Train number');
    validateCancelledStatus(cancelledStatus);
    if (typeof type !== 'string' || !type.trim() || Array.from(type.trim()).length > 20) {
      invalidInput('Train type must contain 1 to 20 characters.');
    }

    const record = await recordService.createRecord({
      id, type: type.trim(), company: company.trim(), number, cancelledStatus,
    });
    res.set('X-Replication-Status', record.replication.status);
    res.status(201).json(record);

  } catch (error) {
    next(error);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    validateInteger(req.params.id, 'Record ID');
    validateCompany(req.body?.company);
    validateCancelledStatus(req.body?.cancelledStatus);
    const record = await recordService.updateRecord(
      req.params.id,
      req.body.cancelledStatus,
      req.body.company.trim());
    res.set('X-Replication-Status', record.replication.status);
    res.status(200).json(record);

  } catch (error) {
    next(error);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    validateInteger(req.params.id, 'Record ID');
    validateCompany(req.query.company);
    const result = await recordService.deleteRecord(
      req.params.id,
      req.query.company.trim());
    res.set('X-Replication-Status', result.replication.status);
    res.sendStatus(204);

  } catch (error) {
    next(error);
  }
});

export default router;
