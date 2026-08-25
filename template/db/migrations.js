'use strict';

const crypto = require('crypto');

// Ordered, versioned migrations. Applied versions and checksums are recorded so
// ALTER statements run exactly once and editing an already-applied migration
// fails loudly instead of silently producing divergent schemas.
//
// The audit table is append-only at the SQLite layer: UPDATE and DELETE are
// blocked by triggers with RAISE(ABORT), not by app-level discipline. An audit
// log the app can quietly rewrite is a diary, not an audit.

const BASE_SCHEMA = [
  // -- app data: replace/extend with your domain tables (append-only) --------
  `CREATE TABLE IF NOT EXISTS kv (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL,
     updated_at TEXT NOT NULL DEFAULT (datetime('now'))
   )`,

  // -- approval queue (see approvals/queue.js) -------------------------------
  `CREATE TABLE IF NOT EXISTS approval_items (
     id TEXT PRIMARY KEY,
     lane TEXT NOT NULL,
     title TEXT NOT NULL,
     payload_json TEXT NOT NULL,
     preview TEXT NOT NULL DEFAULT '',
     preview_hash TEXT NOT NULL DEFAULT '',
     status TEXT NOT NULL DEFAULT 'draft',
     status_reason TEXT NOT NULL DEFAULT '',
     approved_by TEXT NOT NULL DEFAULT '',
     approved_hash TEXT NOT NULL DEFAULT '',
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     updated_at TEXT NOT NULL DEFAULT (datetime('now'))
   )`,
  `CREATE INDEX IF NOT EXISTS idx_approval_items_status ON approval_items(status)`,

  // Send-mutex: one successful dispatch per (lane, content). Survives process
  // races because the constraint lives in the database, not the app.
  `CREATE TABLE IF NOT EXISTS sends (
     lane TEXT NOT NULL,
     content_hash TEXT NOT NULL,
     item_id TEXT NOT NULL,
     sent_at TEXT NOT NULL DEFAULT (datetime('now')),
     UNIQUE(lane, content_hash)
   )`,

  // -- audit log: append-only, enforced by the engine ------------------------
  `CREATE TABLE IF NOT EXISTS audit_events (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     at TEXT NOT NULL DEFAULT (datetime('now')),
     actor TEXT NOT NULL DEFAULT 'app',
     event TEXT NOT NULL,
     item_id TEXT NOT NULL DEFAULT '',
     detail TEXT NOT NULL DEFAULT ''
   )`,
  `CREATE TRIGGER IF NOT EXISTS audit_events_no_update
     BEFORE UPDATE ON audit_events
     BEGIN SELECT RAISE(ABORT, 'audit_events is append-only'); END`,
  `CREATE TRIGGER IF NOT EXISTS audit_events_no_delete
     BEFORE DELETE ON audit_events
     BEGIN SELECT RAISE(ABORT, 'audit_events is append-only'); END`,
];

const MIGRATIONS = [
  { version: 1, name: 'base-schema', statements: BASE_SCHEMA },
];

function migrationChecksum(migration) {
  return crypto.createHash('sha256').update(migration.statements.join('\n-- statement --\n')).digest('hex');
}

function migrate(db, migrations = MIGRATIONS) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    checksum TEXT NOT NULL,
    applied_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);

  let priorVersion = 0;
  for (const migration of migrations) {
    if (!Number.isInteger(migration.version) || migration.version <= priorVersion) {
      throw new Error('migrations must have unique, strictly increasing positive integer versions');
    }
    if (!Array.isArray(migration.statements) || migration.statements.length === 0) {
      throw new Error(`migration ${migration.version} has no statements`);
    }
    priorVersion = migration.version;
    const checksum = migrationChecksum(migration);
    let began = false;
    try {
      db.exec('BEGIN IMMEDIATE');
      began = true;
      const applied = db.prepare('SELECT name, checksum FROM schema_migrations WHERE version = ?').get(migration.version);
      if (applied) {
        if (applied.name !== migration.name || applied.checksum !== checksum) {
          throw new Error(`applied migration ${migration.version} (${applied.name}) was modified`);
        }
      } else {
        for (const sql of migration.statements) db.exec(sql);
        db.prepare('INSERT INTO schema_migrations (version, name, checksum) VALUES (?, ?, ?)')
          .run(migration.version, migration.name, checksum);
      }
      db.exec('COMMIT');
      began = false;
    } catch (error) {
      if (began) {
        try { db.exec('ROLLBACK'); } catch { /* preserve the original migration error */ }
      }
      throw error;
    }
  }
}

function audit(db, event, itemId = '', detail = '', actor = 'app') {
  db.prepare('INSERT INTO audit_events (actor, event, item_id, detail) VALUES (?, ?, ?, ?)')
    .run(actor, event, itemId, typeof detail === 'string' ? detail : JSON.stringify(detail));
}

module.exports = { MIGRATIONS, migrate, audit, migrationChecksum };
