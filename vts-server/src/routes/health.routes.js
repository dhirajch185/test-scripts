'use strict';

const express = require('express');

const START_TIME = process.hrtime.bigint();

function healthRouter(store) {
  const router = express.Router();

  router.get('/health', (req, res) => {
    const uptimeSec = Number(process.hrtime.bigint() - START_TIME) / 1e9;
    res.json({ status: 'ok', uptimeSec });
  });

  router.get('/api/status', (req, res) => {
    res.json({
      tables: store.tables.size,
      counters: store.counters.size,
      pid: process.pid,
    });
  });

  return router;
}

module.exports = { healthRouter };
