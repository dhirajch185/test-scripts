'use strict';

const express = require('express');
const { HttpError } = require('../middleware/HttpError');
const { asyncHandler } = require('../middleware/asyncHandler');
const fileStore = require('../persistence/fileStore');
const csv = require('../persistence/csv');

function persistenceRouter(store) {
  const router = express.Router();

  // ---- per-table save/load ----

  router.post('/tables/:name/save', asyncHandler(async (req, res) => {
    const { file, format } = req.body || {};
    if (!file) throw new HttpError(400, 'MISSING_FILE', 'file is required');
    const fmt = fileStore.formatFromFilename(file, format);

    const rows = store.getTableRowsForExport(req.params.name);
    const table = store.getTable(req.params.name);

    const text = fmt === 'csv' ? csv.write(rows, ['id', ...table.columns]) : JSON.stringify(rows, null, 2);
    await fileStore.writeTextFile(file, text);

    res.json({ table: req.params.name, file, rowsSaved: rows.length });
  }));

  router.post('/tables/:name/load', asyncHandler(async (req, res) => {
    const { file, format, mode } = req.body || {};
    if (!file) throw new HttpError(400, 'MISSING_FILE', 'file is required');
    const fmt = fileStore.formatFromFilename(file, format);

    const text = await fileStore.readTextFile(file);
    let rows;
    let columns;
    if (fmt === 'csv') {
      const parsed = csv.parse(text);
      columns = parsed.columns.filter((c) => c !== 'id');
      rows = parsed.rows;
    } else {
      rows = JSON.parse(text);
      if (!Array.isArray(rows)) {
        throw new HttpError(400, 'INVALID_FILE', 'JSON file must contain an array of row objects');
      }
    }

    const table = store.loadRowsIntoTable(req.params.name, rows, { mode, columns });
    res.json({ table: table.name, rowsLoaded: rows.length });
  }));

  // ---- whole-store snapshot ----

  router.post('/snapshot/save', asyncHandler(async (req, res) => {
    const { file } = req.body || {};
    if (!file) throw new HttpError(400, 'MISSING_FILE', 'file is required');
    const snapshot = store.snapshot();
    await fileStore.writeTextFile(file, JSON.stringify(snapshot, null, 2));
    res.json({
      file,
      tablesSaved: snapshot.tables.length,
      countersSaved: snapshot.counters.length,
    });
  }));

  router.post('/snapshot/load', asyncHandler(async (req, res) => {
    const { file } = req.body || {};
    if (!file) throw new HttpError(400, 'MISSING_FILE', 'file is required');
    const text = await fileStore.readTextFile(file);
    let data;
    try {
      data = JSON.parse(text);
    } catch (err) {
      throw new HttpError(400, 'INVALID_FILE', 'file is not valid JSON');
    }
    store.restoreSnapshot(data);
    res.json({
      file,
      tablesLoaded: data.tables.length,
      countersLoaded: data.counters.length,
    });
  }));

  return router;
}

module.exports = { persistenceRouter };
