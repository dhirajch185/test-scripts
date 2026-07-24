'use strict';

const { HttpError } = require('../middleware/HttpError');
const { IdGenerator } = require('./idGenerator');

const NAME_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function assertValidName(name, kind) {
  if (typeof name !== 'string' || !NAME_PATTERN.test(name)) {
    throw new HttpError(
      400,
      'INVALID_NAME',
      `${kind} name must match ${NAME_PATTERN} (got: ${JSON.stringify(name)})`
    );
  }
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * In-memory data engine: tables (rows + dequeue queue) and counters.
 * Everything here is synchronous — no `await` may be introduced into the
 * mutation paths (next-row dequeue, counter increment/decrement), since
 * that synchronicity is what makes each operation atomic under Node's
 * single-threaded event loop despite concurrent overlapping HTTP requests.
 */
class Store {
  constructor() {
    this.tables = new Map();
    this.counters = new Map();
  }

  // ---------------------------------------------------------------- tables

  createTable(name, columns = [], recycle = false) {
    assertValidName(name, 'Table');
    if (this.tables.has(name)) {
      throw new HttpError(409, 'TABLE_EXISTS', `Table '${name}' already exists`);
    }
    if (!Array.isArray(columns) || !columns.every((c) => typeof c === 'string')) {
      throw new HttpError(400, 'INVALID_COLUMNS', 'columns must be an array of strings');
    }
    const table = {
      name,
      columns: columns.slice(),
      rows: new Map(),
      ids: new IdGenerator(1),
      dequeueQueue: [],
      recycle: Boolean(recycle),
    };
    this.tables.set(name, table);
    return this.describeTable(table);
  }

  listTables() {
    return Array.from(this.tables.values()).map((t) => this.describeTable(t));
  }

  _getTableOrThrow(name) {
    const table = this.tables.get(name);
    if (!table) {
      throw new HttpError(404, 'TABLE_NOT_FOUND', `Table '${name}' does not exist`);
    }
    return table;
  }

  getTable(name) {
    return this.describeTable(this._getTableOrThrow(name));
  }

  describeTable(table) {
    return {
      name: table.name,
      columns: table.columns,
      recycle: table.recycle,
      rowCount: table.rows.size,
      remainingCount: table.dequeueQueue.length,
    };
  }

  deleteTable(name) {
    this._getTableOrThrow(name);
    this.tables.delete(name);
  }

  setTableRecycle(name, recycle) {
    const table = this._getTableOrThrow(name);
    table.recycle = Boolean(recycle);
    return this.describeTable(table);
  }

  // ------------------------------------------------------------------ rows

  insertRow(tableName, fields) {
    const table = this._getTableOrThrow(tableName);
    if (!isPlainObject(fields)) {
      throw new HttpError(400, 'INVALID_ROW', 'row body must be a JSON object');
    }
    const id = table.ids.next();
    const row = { id, ...fields };
    table.rows.set(id, row);
    table.dequeueQueue.push(id);
    return { ...row };
  }

  listRows(tableName, { limit, offset, filters } = {}) {
    const table = this._getTableOrThrow(tableName);
    let rows = Array.from(table.rows.values());

    if (filters) {
      for (const [col, val] of Object.entries(filters)) {
        rows = rows.filter((r) => String(r[col]) === String(val));
      }
    }

    const total = rows.length;
    const start = Number.isInteger(offset) && offset > 0 ? offset : 0;
    const end = Number.isInteger(limit) && limit >= 0 ? start + limit : undefined;
    rows = rows.slice(start, end);

    return { rows: rows.map((r) => ({ ...r })), total };
  }

  _getRowOrThrow(table, id) {
    const row = table.rows.get(id);
    if (!row) {
      throw new HttpError(
        404,
        'ROW_NOT_FOUND',
        `Row '${id}' does not exist in table '${table.name}'`
      );
    }
    return row;
  }

  getRow(tableName, id) {
    const table = this._getTableOrThrow(tableName);
    return { ...this._getRowOrThrow(table, id) };
  }

  replaceRow(tableName, id, fields) {
    const table = this._getTableOrThrow(tableName);
    this._getRowOrThrow(table, id);
    if (!isPlainObject(fields)) {
      throw new HttpError(400, 'INVALID_ROW', 'row body must be a JSON object');
    }
    const row = { ...fields, id };
    table.rows.set(id, row);
    return { ...row };
  }

  mergeRow(tableName, id, fields) {
    const table = this._getTableOrThrow(tableName);
    const existing = this._getRowOrThrow(table, id);
    if (!isPlainObject(fields)) {
      throw new HttpError(400, 'INVALID_ROW', 'row body must be a JSON object');
    }
    const row = { ...existing, ...fields, id };
    table.rows.set(id, row);
    return { ...row };
  }

  deleteRow(tableName, id) {
    const table = this._getTableOrThrow(tableName);
    this._getRowOrThrow(table, id);
    table.rows.delete(id);
    const queueIdx = table.dequeueQueue.indexOf(id);
    if (queueIdx !== -1) {
      table.dequeueQueue.splice(queueIdx, 1);
    }
  }

  // ------------------------------------------------------- next-row (VTS core)

  /**
   * ATOMIC: no await between check and mutate. Everything below runs
   * synchronously within a single request handler's call stack, so no
   * other request can observe or mutate dequeueQueue in between.
   */
  nextRow(tableName) {
    const table = this._getTableOrThrow(tableName);

    if (table.dequeueQueue.length === 0 && table.recycle) {
      // Refill from all currently-known rows, in insertion order.
      table.dequeueQueue = Array.from(table.rows.keys());
    }

    if (table.dequeueQueue.length === 0) {
      throw new HttpError(
        404,
        'ROWS_EXHAUSTED',
        `No more unused rows in table '${tableName}'`
      );
    }

    const id = table.dequeueQueue.shift();
    const row = table.rows.get(id);
    return { row: { ...row }, remaining: table.dequeueQueue.length };
  }

  // ------------------------------------------------------------- counters

  createCounter(name, initial = 0) {
    assertValidName(name, 'Counter');
    if (this.counters.has(name)) {
      throw new HttpError(409, 'COUNTER_EXISTS', `Counter '${name}' already exists`);
    }
    if (!Number.isInteger(initial)) {
      throw new HttpError(400, 'INVALID_VALUE', 'initial must be an integer');
    }
    const counter = { name, value: initial };
    this.counters.set(name, counter);
    return { ...counter };
  }

  listCounters() {
    return Array.from(this.counters.values()).map((c) => ({ ...c }));
  }

  _getCounterOrThrow(name) {
    const counter = this.counters.get(name);
    if (!counter) {
      throw new HttpError(404, 'COUNTER_NOT_FOUND', `Counter '${name}' does not exist`);
    }
    return counter;
  }

  getCounter(name) {
    return { ...this._getCounterOrThrow(name) };
  }

  // ATOMIC: no await between check and mutate.
  incrementCounter(name, by = 1) {
    const counter = this._getCounterOrThrow(name);
    if (!Number.isInteger(by)) {
      throw new HttpError(400, 'INVALID_VALUE', 'by must be an integer');
    }
    counter.value += by;
    return { ...counter };
  }

  // ATOMIC: no await between check and mutate.
  decrementCounter(name, by = 1) {
    const counter = this._getCounterOrThrow(name);
    if (!Number.isInteger(by)) {
      throw new HttpError(400, 'INVALID_VALUE', 'by must be an integer');
    }
    counter.value -= by;
    return { ...counter };
  }

  setCounter(name, value) {
    const counter = this._getCounterOrThrow(name);
    if (!Number.isInteger(value)) {
      throw new HttpError(400, 'INVALID_VALUE', 'value must be an integer');
    }
    counter.value = value;
    return { ...counter };
  }

  deleteCounter(name) {
    this._getCounterOrThrow(name);
    this.counters.delete(name);
  }

  // ---------------------------------------------------------- persistence

  /** Raw row array (in id order) for a table, used by save/snapshot. */
  getTableRowsForExport(tableName) {
    const table = this._getTableOrThrow(tableName);
    return Array.from(table.rows.values()).map((r) => ({ ...r }));
  }

  /**
   * Loads rows into a table, creating it if it doesn't exist yet.
   * mode: 'replace' (default) clears existing rows/queue first; 'append' adds on top.
   */
  loadRowsIntoTable(tableName, rows, { mode = 'replace', columns } = {}) {
    assertValidName(tableName, 'Table');
    if (!Array.isArray(rows)) {
      throw new HttpError(400, 'INVALID_ROWS', 'rows must be an array of objects');
    }

    let table = this.tables.get(tableName);
    if (!table) {
      table = this.createTableRaw(tableName, columns || inferColumns(rows));
    }

    if (mode === 'replace') {
      table.rows = new Map();
      table.dequeueQueue = [];
      table.ids = new IdGenerator(1);
    } else if (mode !== 'append') {
      throw new HttpError(400, 'INVALID_MODE', "mode must be 'replace' or 'append'");
    }

    for (const fields of rows) {
      if (!isPlainObject(fields)) {
        throw new HttpError(400, 'INVALID_ROW', 'each row must be a JSON object');
      }
      // Preserve an explicit numeric id from the file if present and free,
      // otherwise assign the next auto-increment id.
      const { id: providedId, ...rest } = fields;
      let id;
      if (Number.isInteger(providedId) && !table.rows.has(providedId)) {
        id = providedId;
      } else {
        id = table.ids.next();
      }
      const row = { id, ...rest };
      table.rows.set(id, row);
      table.dequeueQueue.push(id);
    }

    return this.describeTable(table);
  }

  /** Internal helper: create a table without the public 409-on-exists check. */
  createTableRaw(name, columns = [], recycle = false) {
    const table = {
      name,
      columns: columns.slice(),
      rows: new Map(),
      ids: new IdGenerator(1),
      dequeueQueue: [],
      recycle: Boolean(recycle),
    };
    this.tables.set(name, table);
    return table;
  }

  /** Full-store snapshot for save-everything / load-everything. */
  snapshot() {
    return {
      tables: Array.from(this.tables.values()).map((t) => ({
        name: t.name,
        columns: t.columns,
        recycle: t.recycle,
        rows: Array.from(t.rows.values()).map((r) => ({ ...r })),
      })),
      counters: Array.from(this.counters.values()).map((c) => ({ ...c })),
    };
  }

  restoreSnapshot(data) {
    if (!isPlainObject(data) || !Array.isArray(data.tables) || !Array.isArray(data.counters)) {
      throw new HttpError(400, 'INVALID_SNAPSHOT', 'snapshot must have tables[] and counters[]');
    }
    this.tables = new Map();
    this.counters = new Map();
    for (const t of data.tables) {
      const table = this.createTableRaw(t.name, t.columns || [], t.recycle || false);
      for (const fields of t.rows || []) {
        const { id, ...rest } = fields;
        const rowId = Number.isInteger(id) ? id : table.ids.next();
        table.rows.set(rowId, { id: rowId, ...rest });
        table.dequeueQueue.push(rowId);
      }
    }
    for (const c of data.counters) {
      this.counters.set(c.name, { name: c.name, value: c.value });
    }
  }
}

function inferColumns(rows) {
  if (rows.length === 0) return [];
  return Object.keys(rows[0]).filter((k) => k !== 'id');
}

module.exports = { Store, NAME_PATTERN, assertValidName };
