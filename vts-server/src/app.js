'use strict';

const express = require('express');
const { Store } = require('./store/Store');
const { tablesRouter } = require('./routes/tables.routes');
const { nextRowRouter } = require('./routes/nextRow.routes');
const { countersRouter } = require('./routes/counters.routes');
const { persistenceRouter } = require('./routes/persistence.routes');
const { healthRouter } = require('./routes/health.routes');
const { errorHandler } = require('./middleware/errorHandler');
const { notFound } = require('./middleware/notFound');

/**
 * Builds an Express app around a fresh (or provided) Store instance.
 * Kept as a factory, separate from server.js's app.listen(), so the
 * smoke test / any future test harness can require() an app without
 * binding a port.
 */
function createApp(store = new Store()) {
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));

  app.use(healthRouter(store));
  app.use('/api', tablesRouter(store));
  app.use('/api', nextRowRouter(store));
  app.use('/api', countersRouter(store));
  app.use('/api', persistenceRouter(store));

  app.use(notFound);
  app.use(errorHandler);

  app.locals.store = store;
  return app;
}

module.exports = { createApp };
