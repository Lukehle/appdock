'use strict';

// Migrations as idempotent DDL, re-run on every boot. No version table, no
// migration framework: every statement is CREATE ... IF NOT EXISTS (or a
// trigger guarded the same way), so running the full list is always safe.
// To evolve the schema, APPEND statements — never edit or remove old ones.
//
// The audit table is append-only at the SQLite layer: UPDATE and DELETE are
// blocked by triggers with RAISE(ABORT), not by app-level discipline. An audit
// log the app can quietly rewrite is a diary, not an audit.

const MIGRATIONS = [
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

function migrate(db) {
  for (const sql of MIGRATIONS) db.exec(sql);
}

function audit(db, event, itemId = '', detail = '', actor = 'app') {
  db.prepare('INSERT INTO audit_events (actor, event, item_id, detail) VALUES (?, ?, ?, ?)')
    .run(actor, event, itemId, typeof detail === 'string' ? detail : JSON.stringify(detail));
}

module.exports = { MIGRATIONS, migrate, audit };
