'use strict';

// Express 4 does not catch rejected promises thrown by `async` route
// handlers, so an error inside one becomes an unhandled rejection and
// crashes the process. Wrap async handlers with this so errors reach
// errorHandler.js via next(err) like every synchronous route already does.
function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

module.exports = { asyncHandler };
