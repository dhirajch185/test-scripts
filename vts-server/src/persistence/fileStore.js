'use strict';

const fs = require('fs/promises');
const path = require('path');
const { HttpError } = require('../middleware/HttpError');

const DATA_DIR = path.resolve(__dirname, '..', '..', 'data');
const FILENAME_PATTERN = /^[A-Za-z0-9_-]{1,64}\.(json|csv)$/;

/** Resolves `filename` to an absolute path confined to DATA_DIR, or throws 400. */
function resolveSafePath(filename) {
  if (typeof filename !== 'string' || !FILENAME_PATTERN.test(filename)) {
    throw new HttpError(
      400,
      'INVALID_FILENAME',
      `file must match ${FILENAME_PATTERN} (no paths, only a bare .json or .csv filename)`
    );
  }
  const resolved = path.resolve(DATA_DIR, filename);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    throw new HttpError(400, 'INVALID_FILENAME', 'file must resolve inside the data directory');
  }
  return resolved;
}

function formatFromFilename(filename, explicitFormat) {
  if (explicitFormat) return explicitFormat;
  return filename.toLowerCase().endsWith('.csv') ? 'csv' : 'json';
}

async function readTextFile(filename) {
  const fullPath = resolveSafePath(filename);
  try {
    return await fs.readFile(fullPath, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new HttpError(404, 'FILE_NOT_FOUND', `File '${filename}' not found in data directory`);
    }
    throw err;
  }
}

async function writeTextFile(filename, text) {
  const fullPath = resolveSafePath(filename);
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(fullPath, text, 'utf8');
}

module.exports = { DATA_DIR, resolveSafePath, formatFromFilename, readTextFile, writeTextFile };
