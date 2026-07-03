'use strict';

const express = require('express');

function tablesRouter(store) {
  const router = express.Router();

  // ---- table management ----

  router.post('/tables', (req, res) => {
    const { name, columns, recycle } = req.body || {};
    const table = store.createTable(name, columns, recycle);
    res.status(201).json(table);
  });

  router.get('/tables', (req, res) => {
    res.json({ tables: store.listTables() });
  });

  router.get('/tables/:name', (req, res) => {
    res.json(store.getTable(req.params.name));
  });

  router.patch('/tables/:name', (req, res) => {
    const { recycle } = req.body || {};
    res.json(store.setTableRecycle(req.params.name, recycle));
  });

  router.delete('/tables/:name', (req, res) => {
    store.deleteTable(req.params.name);
    res.status(204).end();
  });

  // ---- row CRUD ----

  router.post('/tables/:name/rows', (req, res) => {
    const row = store.insertRow(req.params.name, req.body);
    res.status(201).json(row);
  });

  router.get('/tables/:name/rows', (req, res) => {
    const { limit, offset, ...rest } = req.query;
    const filters = { ...rest };
    delete filters.limit;
    delete filters.offset;

    const result = store.listRows(req.params.name, {
      limit: limit !== undefined ? Number(limit) : undefined,
      offset: offset !== undefined ? Number(offset) : undefined,
      filters: Object.keys(filters).length > 0 ? filters : undefined,
    });
    res.json({ rows: result.rows, total: result.total, limit: limit ?? null, offset: offset ?? null });
  });

  router.get('/tables/:name/rows/:id', (req, res) => {
    res.json(store.getRow(req.params.name, Number(req.params.id)));
  });

  router.put('/tables/:name/rows/:id', (req, res) => {
    res.json(store.replaceRow(req.params.name, Number(req.params.id), req.body));
  });

  router.patch('/tables/:name/rows/:id', (req, res) => {
    res.json(store.mergeRow(req.params.name, Number(req.params.id), req.body));
  });

  router.delete('/tables/:name/rows/:id', (req, res) => {
    store.deleteRow(req.params.name, Number(req.params.id));
    res.status(204).end();
  });

  return router;
}

module.exports = { tablesRouter };
