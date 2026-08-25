'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDatabase } = require('../db/lib');
const { MIGRATIONS, migrate, audit } = require('../db/migrations');

function freshDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'appdock-db-'));
  return openDatabase(path.join(dir, 't.db'));
}

test('seam loads an engine and reports which', () => {
  const db = freshDb();
  assert.ok(['node:sqlite', 'better-sqlite3'].includes(db.engine), db.engine);
  db.exec('CREATE TABLE t (a TEXT)');
  db.prepare('INSERT INTO t (a) VALUES (?)').run('x');
  assert.equal(db.prepare('SELECT a FROM t').get().a, 'x');
  assert.equal(db.prepare('SELECT a FROM t').all().length, 1);
});

test('WAL mode is active', () => {
  const db = freshDb();
  assert.equal(String(db.prepare('PRAGMA journal_mode').get().journal_mode).toLowerCase(), 'wal');
});

test('migrations are idempotent — running twice changes nothing and throws nothing', () => {
  const db = freshDb();
  migrate(db);
  migrate(db);
  audit(db, 'test-event', 'id1', 'detail');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM audit_events').get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get().n, 1);
});

test('an appended ALTER migration runs once and is checksum-protected', () => {
  const db = freshDb();
  const migrations = [
    ...MIGRATIONS,
    { version: 2, name: 'kv-note', statements: ["ALTER TABLE kv ADD COLUMN note TEXT NOT NULL DEFAULT ''"] },
  ];
  migrate(db, migrations);
  migrate(db, migrations);
  const columns = db.prepare('PRAGMA table_info(kv)').all().filter((column) => column.name === 'note');
  assert.equal(columns.length, 1, 'ALTER must not run twice');

  const edited = [
    ...MIGRATIONS,
    { version: 2, name: 'kv-note', statements: ["ALTER TABLE kv ADD COLUMN changed TEXT"] },
  ];
  assert.throws(() => migrate(db, edited), /was modified/);
});

// The audit table is append-only AT THE ENGINE — an app bug or a curious
// script cannot rewrite history.
test('audit_events refuses UPDATE and DELETE via triggers', () => {
  const db = freshDb();
  migrate(db);
  audit(db, 'evt');
  assert.throws(() => db.prepare("UPDATE audit_events SET event = 'rewritten'").run(), /append-only/);
  assert.throws(() => db.prepare('DELETE FROM audit_events').run(), /append-only/);
});

test('sends UNIQUE(lane, content_hash) is the cross-process dispatch mutex', () => {
  const db = freshDb();
  migrate(db);
  db.prepare('INSERT INTO sends (lane, content_hash, item_id) VALUES (?, ?, ?)').run('l', 'h', 'a');
  assert.throws(() => db.prepare('INSERT INTO sends (lane, content_hash, item_id) VALUES (?, ?, ?)').run('l', 'h', 'b'));
});
