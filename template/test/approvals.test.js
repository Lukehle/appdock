'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDatabase } = require('../db/lib');
const { migrate } = require('../db/migrations');
const { createQueue, hashPreview } = require('../approvals/queue');

// The queue's three safety rules, each pinned: hash-of-what-leaves, DB-level
// dispatch mutexes, and tri-state verify with no auto-retry.

function makeQueue(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'appdock-q-'));
  const db = openDatabase(path.join(dir, 't.db'));
  migrate(db);
  const calls = { execute: 0, verify: 0 };
  const adapter = {
    validate: (p) => (p && p.msg ? { ok: true } : { ok: false, errors: ['msg required'] }),
    renderPreview: (p) => `SEND: ${p.msg}`,
    execute: async () => { calls.execute += 1; if (overrides.executeThrows) throw new Error('boom'); },
    verify: async () => { calls.verify += 1; return overrides.verifyResult || 'confirmed'; },
    verifyStrength: 'independent',
  };
  const gate = overrides.gate || (() => ({ allowed: true }));
  const queue = createQueue({ db, adapters: { demo: adapter }, gate, approvers: overrides.approvers || null });
  return { queue, db, calls };
}

function stagedItem(queue, msg = 'hello') {
  const item = queue.draft('demo', 'test item', { msg });
  return queue.stage(item.id);
}

test('happy path: draft → stage → approve → execute → sent_verified, fully audited', async () => {
  const { queue, db, calls } = makeQueue();
  const staged = stagedItem(queue);
  assert.equal(staged.status, 'staged');
  assert.equal(staged.preview, 'SEND: hello');
  const approved = queue.approve(staged.id, { approver: 'sam', hash: staged.preview_hash });
  assert.equal(approved.status, 'approved');
  assert.equal(approved.approved_by, 'sam');
  const done = await queue.execute(staged.id);
  assert.equal(done.status, 'sent_verified');
  assert.equal(calls.execute, 1);
  const events = db.prepare('SELECT event FROM audit_events').all().map((r) => r.event);
  for (const e of ['draft', 'status:staged', 'status:approved', 'status:executing', 'status:sent_verified']) {
    assert.ok(events.includes(e), `missing audit event ${e}`);
  }
});

test('stale-hash guard: approving with the wrong hash is refused', () => {
  const { queue } = makeQueue();
  const staged = stagedItem(queue);
  assert.throws(() => queue.approve(staged.id, { approver: 'sam', hash: 'not-the-hash' }), /stale approval/);
});

test('editing resets to draft and invalidates the old hash', () => {
  const { queue } = makeQueue();
  const staged = stagedItem(queue);
  const oldHash = staged.preview_hash;
  const edited = queue.edit(staged.id, { msg: 'changed' });
  assert.equal(edited.status, 'draft');
  assert.equal(edited.preview_hash, '');
  const restaged = queue.stage(staged.id);
  assert.notEqual(restaged.preview_hash, oldHash);
  assert.throws(() => queue.approve(staged.id, { approver: 'sam', hash: oldHash }), /stale approval/);
});

test('payload mutated after approval fails preflight at execute (hash re-check)', async () => {
  const { queue, db } = makeQueue();
  const staged = stagedItem(queue);
  queue.approve(staged.id, { approver: 'sam', hash: staged.preview_hash });
  // Simulate a rogue write path mutating the payload behind the queue's back.
  db.prepare('UPDATE approval_items SET payload_json = ? WHERE id = ?').run(JSON.stringify({ msg: 'evil' }), staged.id);
  const result = await queue.execute(staged.id);
  assert.equal(result.status, 'failed_preflight');
  assert.match(result.status_reason, /changed since approval/);
});

test('claim mutex: a second execute cannot run', async () => {
  const { queue, calls } = makeQueue();
  const staged = stagedItem(queue);
  queue.approve(staged.id, { approver: 'sam', hash: staged.preview_hash });
  await queue.execute(staged.id);
  await assert.rejects(() => queue.execute(staged.id), /cannot execute|claim race/);
  assert.equal(calls.execute, 1);
});

test('send mutex: identical content on the same lane refuses at the database', async () => {
  const { queue } = makeQueue();
  const a = stagedItem(queue, 'same message');
  queue.approve(a.id, { approver: 'sam', hash: a.preview_hash });
  assert.equal((await queue.execute(a.id)).status, 'sent_verified');
  const b = stagedItem(queue, 'same message');
  queue.approve(b.id, { approver: 'sam', hash: b.preview_hash });
  const second = await queue.execute(b.id);
  assert.equal(second.status, 'failed_preflight');
  assert.match(second.status_reason, /duplicate send/);
});

test('verify unknown/unconfirmed parks as sent_unverified; only a named human resolves; never re-executable', async () => {
  const { queue } = makeQueue({ verifyResult: 'unknown' });
  const staged = stagedItem(queue);
  queue.approve(staged.id, { approver: 'sam', hash: staged.preview_hash });
  const parked = await queue.execute(staged.id);
  assert.equal(parked.status, 'sent_unverified');
  await assert.rejects(() => queue.execute(staged.id), /cannot execute/);
  assert.throws(() => queue.kill(staged.id), /cannot killed from sent_unverified|cannot/);
  assert.throws(() => queue.resolve(staged.id, { resolver: '', note: 'x' }), /named resolver/);
  assert.equal(queue.resolve(staged.id, { resolver: 'sam', note: 'checked destination, it landed' }).status, 'resolved');
});

test('adapter execute throwing parks as sent_unverified — dispatch was ATTEMPTED', async () => {
  const { queue } = makeQueue({ executeThrows: true });
  const staged = stagedItem(queue);
  queue.approve(staged.id, { approver: 'sam', hash: staged.preview_hash });
  const parked = await queue.execute(staged.id);
  assert.equal(parked.status, 'sent_unverified');
});

test('gate blocks before dispatch as failed_preflight', async () => {
  const { queue, calls } = makeQueue({ gate: () => ({ allowed: false, reason: 'STOP present' }) });
  const staged = stagedItem(queue);
  queue.approve(staged.id, { approver: 'sam', hash: staged.preview_hash });
  const blocked = await queue.execute(staged.id);
  assert.equal(blocked.status, 'failed_preflight');
  assert.match(blocked.status_reason, /STOP/);
  assert.equal(calls.execute, 0);
});

test('approver roster is enforced when declared; approval always requires a name', () => {
  const withRoster = makeQueue({ approvers: ['sam'] });
  const staged = stagedItem(withRoster.queue);
  assert.throws(() => withRoster.queue.approve(staged.id, { approver: 'mallory', hash: staged.preview_hash }), /not in roster/);
  assert.throws(() => withRoster.queue.approve(staged.id, { approver: '', hash: staged.preview_hash }), /named approver/);
});

test('queue refuses to exist without an outbound gate', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'appdock-q-'));
  const db = openDatabase(path.join(dir, 't.db'));
  migrate(db);
  assert.throws(() => createQueue({ db, adapters: {} }), /outbound gate/);
});

test('hashPreview is stable and lane-scoped', () => {
  assert.equal(hashPreview('a', 'x'), hashPreview('a', 'x'));
  assert.notEqual(hashPreview('a', 'x'), hashPreview('b', 'x'));
});
