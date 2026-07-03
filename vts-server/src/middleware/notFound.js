'use strict';

function notFound(req, res) {
  res.status(404).json({
    error: { code: 'NOT_FOUND', message: `No route ${req.method} ${req.path}` },
  });
}

module.exports = { notFound };
