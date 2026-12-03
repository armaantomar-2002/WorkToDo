'use strict';
const express = require('express');
const { assertUuid } = require('../../http/validate');
const v = require('./plan.validator');

/** Mounted at /api/v1/plan. All routes are authenticated and scoped to the caller. */
function planRouter({ service, authenticate }) {
  const r = express.Router(); r.use(authenticate);
  r.get('/', async (req, res) => res.json(await service.view(req.auth.userId)));
  r.get('/calendar', async (req, res) => res.json(await service.calendar(req.auth.userId, v.calendarQuery(req.query))));
  r.get('/summary', async (req, res) => res.json(await service.summary(req.auth.userId)));
  r.post('/generate', async (req, res) => res.json(await service.generate(req.auth.userId)));
  r.post('/accept', async (req, res) => res.json(await service.accept(req.auth.userId, v.selection(req.body))));
  r.post('/approve-moves', async (req, res) => res.json(await service.approveMoves(req.auth.userId, v.selection(req.body))));
  r.post('/blocks/:id/edit', async (req, res) => res.json(await service.edit(req.auth.userId, assertUuid(req.params.id), v.edit(req.body))));
  r.post('/blocks/:id/drop', async (req, res) => res.json(await service.drop(req.auth.userId, assertUuid(req.params.id))));
  r.delete('/tasks/:id', async (req, res) => res.json(await service.deleteTask(req.auth.userId, assertUuid(req.params.id))));
  return r;
}
module.exports = { planRouter };
