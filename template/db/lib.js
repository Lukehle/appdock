'use strict';

// SQLite seam: prefer Node's built-in node:sqlite (zero install, RC-stable since
// Node ~25.7, present from 22.5), fall back to better-sqlite3 only if the
// built-in is unavailable or broken. Callers never know which is loaded — this
// file normalizes both to { exec, prepare().run/get/all, close }.
//
// WAL mode + a long busy_timeout are set on open: local apps routinely have a
// slow background job holding the write lock (ingest, FTS rebuild) while the
// UI polls — without the timeout, polls throw SQLITE_BUSY instead of waiting.

const path = require('path');
const fs = require('fs');

function openDatabase(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = load(dbPath);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA busy_timeout = 60000');
  db.exec('PRAGMA foreign_keys = ON');
  return db;
}

function load(dbPath) {
  try {
    const { DatabaseSync } = require('node:sqlite');
    const native = new DatabaseSync(dbPath);
    return {
      engine: 'node:sqlite',
      exec: (sql) => native.exec(sql),
      prepare: (sql) => {
        const stmt = native.prepare(sql);
        return {
          run: (...args) => stmt.run(...args),
          get: (...args) => stmt.get(...args),
          all: (...args) => stmt.all(...args),
        };
      },
      close: () => native.close(),
    };
  } catch (builtinError) {
    try {
      // eslint-disable-next-line import/no-extraneous-dependencies
      const Better = require('better-sqlite3');
      const native = new Better(dbPath);
      return {
        engine: 'better-sqlite3',
        exec: (sql) => native.exec(sql),
        prepare: (sql) => {
          const stmt = native.prepare(sql);
          return {
            run: (...args) => stmt.run(...args),
            get: (...args) => stmt.get(...args),
            all: (...args) => stmt.all(...args),
          };
        },
        close: () => native.close(),
      };
    } catch {
      throw new Error(
        `no SQLite available: node:sqlite failed (${builtinError.message}) and better-sqlite3 is not installed. ` +
          `Use Node >= 22.13.0, or: npm install better-sqlite3`
      );
    }
  }
}

module.exports = { openDatabase };
