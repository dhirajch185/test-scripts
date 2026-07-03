'use strict';

const express = require('express');

function nextRowRouter(store) {
  const router = express.Router();

  // ATOMIC: store.nextRow() is fully synchronous internally — this handler
  // does no `await` before the dequeue, so concurrent requests can't race.
  router.post('/tables/:name/next-row', (req, res) => {
    const result = store.nextRow(req.params.name);
    res.json(result);
  });

  return router;
}

module.exports = { nextRowRouter };
