'use strict';

// Minimal dependency-free CSV parser/writer for flat, single-line rows.
// Supports double-quoted fields (with "" as an escaped quote) but does not
// support embedded newlines inside quoted fields — good enough for simple
// test-data tables (usernames, ids, emails, etc.).

function parseLine(line) {
  const fields = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];

    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(field);
      field = '';
    } else {
      field += ch;
    }
  }
  fields.push(field);
  return fields;
}

function parse(text) {
  const lines = text.split(/\r\n|\n/).filter((l) => l.length > 0);
  if (lines.length === 0) return { columns: [], rows: [] };

  const columns = parseLine(lines[0]);
  const rows = lines.slice(1).map((line) => {
    const values = parseLine(line);
    const row = {};
    columns.forEach((col, idx) => {
      row[col] = values[idx] === undefined ? '' : values[idx];
    });
    return row;
  });

  return { columns, rows };
}

function escapeField(value) {
  const str = value === undefined || value === null ? '' : String(value);
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function write(rows, columns) {
  const cols = columns && columns.length > 0 ? columns : inferColumns(rows);
  const header = cols.map(escapeField).join(',');
  const body = rows.map((row) => cols.map((c) => escapeField(row[c])).join(','));
  return [header, ...body].join('\n') + '\n';
}

function inferColumns(rows) {
  const set = new Set();
  for (const row of rows) {
    Object.keys(row).forEach((k) => set.add(k));
  }
  return Array.from(set);
}

module.exports = { parse, write };
