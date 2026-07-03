'use strict';

/**
 * Simple per-table auto-increment integer id generator.
 * Kept as a tiny class so Store.js doesn't need a uuid dependency —
 * ids are short, predictable, and easy to reference from JMeter.
 */
class IdGenerator {
  constructor(start = 1) {
    this._next = start;
  }

  next() {
    return this._next++;
  }
}

module.exports = { IdGenerator };
