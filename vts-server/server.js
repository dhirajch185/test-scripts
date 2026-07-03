'use strict';

const fs = require('fs/promises');
const path = require('path');
const { createApp } = require('./src/app');
const fileStore = require('./src/persistence/fileStore');
const csv = require('./src/persistence/csv');

const PORT = Number(process.env.PORT) || 3000;

const app = createApp();
const store = app.locals.store;

/**
 * Optional startup preload, e.g. VTS_PRELOAD="users:users.json,accounts:accounts.csv"
 * Runs once before the server starts accepting requests — async/await is fine
 * here since it's not on the hot request path.
 */
async function preload() {
  const spec = process.env.VTS_PRELOAD;
  if (!spec) return;

  const entries = spec
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      const [tableName, file] = entry.split(':').map((s) => s.trim());
      return { tableName, file };
    });

  for (const { tableName, file } of entries) {
    if (!tableName || !file) {
      console.warn(`Skipping malformed VTS_PRELOAD entry: "${tableName}:${file}"`);
      continue;
    }
    try {
      const format = fileStore.formatFromFilename(file);
      const text = await fileStore.readTextFile(file);
      let rows;
      let columns;
      if (format === 'csv') {
        const parsed = csv.parse(text);
        rows = parsed.rows;
        columns = parsed.columns.filter((c) => c !== 'id');
      } else {
        rows = JSON.parse(text);
      }
      store.loadRowsIntoTable(tableName, rows, { mode: 'replace', columns });
      console.log(`Preloaded table '${tableName}' from data/${file} (${rows.length} rows)`);
    } catch (err) {
      console.warn(`Failed to preload table '${tableName}' from data/${file}: ${err.message}`);
    }
  }
}

async function autosave() {
  if (process.env.VTS_AUTOSAVE !== 'true') return;
  try {
    const snapshot = store.snapshot();
    await fs.mkdir(fileStore.DATA_DIR, { recursive: true });
    await fs.writeFile(
      path.join(fileStore.DATA_DIR, 'autosave.json'),
      JSON.stringify(snapshot, null, 2),
      'utf8'
    );
    console.log('Autosave snapshot written to data/autosave.json');
  } catch (err) {
    console.warn(`Autosave failed: ${err.message}`);
  }
}

let server;

preload().then(() => {
  server = app.listen(PORT, () => {
    console.log(`vts-server listening on http://localhost:${PORT}`);
  });
});

function shutdown(signal) {
  console.log(`Received ${signal}, shutting down...`);
  autosave().finally(() => {
    if (server) {
      server.close(() => process.exit(0));
    } else {
      process.exit(0);
    }
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
