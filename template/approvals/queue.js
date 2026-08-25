'use strict';

// The approval queue: every outward action (send, post, submit, spend, write to
// a shared system) is STAGED here and a human approves it before it executes.
// Automation goes up to the button; a person presses it.
//
// This is a lean port of a state machine hardened by real incidents. The three
// rules that carry the safety, each with the incident class it prevents:
//
//   1. The approved hash is computed over the RESOLVED OUTBOUND PREVIEW (what
//      will actually leave), and execute re-checks it. Prevents: payload edited
//      or re-rendered after approval — a human approved X, the app sent Y.
//   2. Claiming for execute is a DB-level status transition + the sends table's
//      UNIQUE(lane, content_hash). Prevents: double-dispatch when two processes
//      or a retry race each other.
//   3. verify() is three-valued — confirmed / unconfirmed / unknown — and only
//      'confirmed' closes the item. Anything else parks as sent_unverified,
//      which is NEVER auto-retried and only a human can resolve. Prevents: the
//      worst class — "couldn't confirm, so send again."
//
// States:
//   draft -> staged -> approved -> executing -> sent_verified
//     staged -> held -> staged            (park / release)
//     staged|draft|held -> rejected|killed
//     executing -> failed_preflight       (safe to fix and re-stage)
//     executing -> sent_unverified        (terminal until human resolve())
//     sent_unverified -> resolved

const crypto = require('crypto');
const { audit } = require('../db/migrations');

const RE_APPROVABLE = new Set(['draft', 'staged', 'held', 'failed_preflight', 'rejected']);

function hashPreview(lane, preview) {
  return crypto.createHash('sha256').update(`${lane}\n${preview}`, 'utf8').digest('hex');
}

function createQueue({ db, adapters, gate, approvers = null }) {
  if (!db) throw new Error('queue requires db');
  if (!gate) throw new Error('queue refuses to run without an outbound gate — wire one, even a permissive one, explicitly');
  const now = () => new Date().toISOString();
  const get = (id) => db.prepare('SELECT * FROM approval_items WHERE id = ?').get(id);

  function setStatus(id, status, reason = '', actor = 'app') {
    db.prepare('UPDATE approval_items SET status = ?, status_reason = ?, updated_at = ? WHERE id = ?')
      .run(status, reason, now(), id);
    audit(db, `status:${status}`, id, reason, actor);
  }

  function adapterFor(lane) {
    const adapter = adapters[lane];
    if (!adapter) throw new Error(`no adapter registered for lane "${lane}"`);
    return adapter;
  }

  return {
    draft(lane, title, payload) {
      adapterFor(lane); // fail early on unknown lanes
      const id = crypto.randomUUID();
      db.prepare('INSERT INTO approval_items (id, lane, title, payload_json) VALUES (?, ?, ?, ?)')
        .run(id, lane, title, JSON.stringify(payload));
      audit(db, 'draft', id, title);
      return get(id);
    },

    stage(id) {
      const item = get(id);
      if (!item) throw new Error(`no item ${id}`);
      if (!['draft', 'held', 'failed_preflight'].includes(item.status)) {
        throw new Error(`cannot stage from ${item.status}`);
      }
      const adapter = adapterFor(item.lane);
      const payload = JSON.parse(item.payload_json);
      const check = adapter.validate(payload);
      if (!check.ok) {
        setStatus(id, 'draft', `validation: ${check.errors.join('; ')}`);
        return get(id);
      }
      const preview = adapter.renderPreview(payload);
      const previewHash = hashPreview(item.lane, preview);
      db.prepare('UPDATE approval_items SET preview = ?, preview_hash = ?, updated_at = ? WHERE id = ?')
        .run(preview, previewHash, now(), id);
      setStatus(id, 'staged');
      return get(id);
    },

    edit(id, payload) {
      const item = get(id);
      if (!item) throw new Error(`no item ${id}`);
      if (!['draft', 'staged', 'held'].includes(item.status)) throw new Error(`cannot edit from ${item.status}`);
      // Any edit invalidates prior staging: back to draft, hash cleared.
      db.prepare("UPDATE approval_items SET payload_json = ?, preview = '', preview_hash = '', updated_at = ? WHERE id = ?")
        .run(JSON.stringify(payload), now(), id);
      setStatus(id, 'draft', 'edited');
      return get(id);
    },

    approve(id, { approver, hash }) {
      const item = get(id);
      if (!item) throw new Error(`no item ${id}`);
      if (item.status !== 'staged') throw new Error(`cannot approve from ${item.status}`);
      if (!approver) throw new Error('approval requires a named approver');
      if (approvers && !approvers.includes(approver)) throw new Error(`approver "${approver}" not in roster`);
      if (!hash || hash !== item.preview_hash) {
        throw new Error('stale approval: the preview hash does not match what is currently staged — re-review the item');
      }
      db.prepare('UPDATE approval_items SET approved_by = ?, approved_hash = ?, updated_at = ? WHERE id = ?')
        .run(approver, hash, now(), id);
      setStatus(id, 'approved', '', approver);
      return get(id);
    },

    hold: (id) => transition(id, ['staged'], 'held'),
    release: (id) => transition(id, ['held'], 'staged'),
    reject: (id, reason = '') => transition(id, ['draft', 'staged', 'held'], 'rejected', reason),
    kill: (id, reason = '') => transition(id, ['draft', 'staged', 'held', 'approved', 'failed_preflight'], 'killed', reason),

    async execute(id) {
      const item = get(id);
      if (!item) throw new Error(`no item ${id}`);

      // Claim mutex: the UPDATE only succeeds from 'approved'; a concurrent
      // executor loses the race and gets changes === 0.
      const claimed = db.prepare("UPDATE approval_items SET status = 'executing', updated_at = ? WHERE id = ? AND status = 'approved'")
        .run(now(), id);
      const changes = Number(claimed.changes ?? claimed.changesCount ?? 0);
      if (changes !== 1) throw new Error(`cannot execute from ${item.status} (or lost the claim race)`);
      audit(db, 'status:executing', id);

      // Re-verify the approved hash against a fresh render — the payload must
      // still produce exactly what the human approved.
      const adapter = adapterFor(item.lane);
      const payload = JSON.parse(item.payload_json);
      const freshHash = hashPreview(item.lane, adapter.renderPreview(payload));
      if (freshHash !== item.approved_hash) {
        setStatus(id, 'failed_preflight', 'payload changed since approval');
        return get(id);
      }

      const verdict = gate({ ...item, payload });
      if (!verdict.allowed) {
        setStatus(id, 'failed_preflight', `gate: ${verdict.reason}`);
        return get(id);
      }

      // Send mutex before dispatch: a duplicate (lane, content) refuses here,
      // in the database, no matter which process asks.
      try {
        db.prepare('INSERT INTO sends (lane, content_hash, item_id) VALUES (?, ?, ?)')
          .run(item.lane, item.approved_hash, id);
      } catch {
        setStatus(id, 'failed_preflight', 'duplicate send: this exact content already dispatched on this lane');
        return get(id);
      }

      try {
        await adapter.execute({ ...item, payload });
      } catch (err) {
        // Dispatch was ATTEMPTED — the world may have changed. Never roll back
        // to re-approvable; park for a human.
        setStatus(id, 'sent_unverified', `execute threw: ${err.message}`);
        return get(id);
      }

      let verified = 'unknown';
      try { verified = await adapter.verify({ ...item, payload }); } catch { verified = 'unknown'; }
      if (verified === 'confirmed') setStatus(id, 'sent_verified');
      else setStatus(id, 'sent_unverified', `verify returned ${verified}`);
      return get(id);
    },

    resolve(id, { resolver, note }) {
      const item = get(id);
      if (!item) throw new Error(`no item ${id}`);
      if (item.status !== 'sent_unverified') throw new Error(`resolve is only for sent_unverified (got ${item.status})`);
      if (!resolver) throw new Error('resolve requires a named resolver');
      setStatus(id, 'resolved', note || '', resolver);
      return get(id);
    },

    list(status = null) {
      return status
        ? db.prepare('SELECT * FROM approval_items WHERE status = ? ORDER BY created_at DESC').all(status)
        : db.prepare('SELECT * FROM approval_items ORDER BY created_at DESC').all();
    },
    get,
    hashPreview,
  };

  function transition(id, fromStates, to, reason = '') {
    const item = get(id);
    if (!item) throw new Error(`no item ${id}`);
    if (!fromStates.includes(item.status)) throw new Error(`cannot ${to} from ${item.status}`);
    setStatus(id, to, reason);
    return get(id);
  }
}

module.exports = { createQueue, hashPreview, RE_APPROVABLE };
