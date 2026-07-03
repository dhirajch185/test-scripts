'use strict';

const express = require('express');

function countersRouter(store) {
  const router = express.Router();

  router.post('/counters', (req, res) => {
    const { name, initial } = req.body || {};
    const counter = store.createCounter(name, initial === undefined ? 0 : initial);
    res.status(201).json(counter);
  });

  router.get('/counters', (req, res) => {
    res.json({ counters: store.listCounters() });
  });

  router.get('/counters/:name', (req, res) => {
    res.json(store.getCounter(req.params.name));
  });

  // ATOMIC: no await between read and mutate inside store.incrementCounter().
  router.post('/counters/:name/increment', (req, res) => {
    const { by } = req.body || {};
    res.json(store.incrementCounter(req.params.name, by === undefined ? 1 : by));
  });

  // ATOMIC: no await between read and mutate inside store.decrementCounter().
  router.post('/counters/:name/decrement', (req, res) => {
    const { by } = req.body || {};
    res.json(store.decrementCounter(req.params.name, by === undefined ? 1 : by));
  });

  router.put('/counters/:name', (req, res) => {
    const { value } = req.body || {};
    res.json(store.setCounter(req.params.name, value));
  });

  router.delete('/counters/:name', (req, res) => {
    store.deleteCounter(req.params.name);
    res.status(204).end();
  });

  return router;
}

module.exports = { countersRouter };
