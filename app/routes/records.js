//CRUD routes here

import { Router } from 'express';
import * as recordService from '../services/recordService.js';

const router = Router();

router.get('/:id', async (req, res, next) => {
  try {
    const record = await recordService.getRecord(
      req.params.id,
      req.query.company,
    );

    if (!record) return res.sendStatus(404);
    res.json(record);
  } catch (error) {
    next(error);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const record = await recordService.createRecord(req.body);
    res.status(201).json(record);
  } catch (error) {
    next(error);
  }
});

router.put('/:id', async (req, res, next)=>{
    try {
        const record = await recordService.updateRecord(
            req.params.id,
            req.body.cancelledStatus,
            req.body.company);
        res.status(200).json(record);
    } catch (error){
        next(error);
    }
});

router.delete('/:id', async (req, res, next) =>{
    try{
        await recordService.deleteRecord(
            req.params.id, 
            req.query.company);
        res.sendStatus(204);
    } catch (error) {
    next(error);
    }
});

export default router;