'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Boot the real server module on a scratch port + data dir, exercise it over
// real HTTP. Env must be set before the module loads (config resolves at
// require time).
process.env.APP_PORT = String(17000 + Math.floor(Math.random() * 4000));
process.env.APP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'appdock-srv-'));
process.env.APPDOCK_CONTROL_TOKEN = 'test-control-token-at-least-32-bytes-long';
delete process.env.APP_CONFIG;

const { server, config } = require('../server');
const BASE = `http://127.0.0.1:${config.port}`;

test.before(() => new Promise((resolve) => server.listen(config.port, '127.0.0.1', resolve)));
test.after(() => new Promise((resolve) => server.close(resolve)));

async function api(pathname, body, headers = {}) {
  const res = await fetch(`${BASE}${pathname}`, body
    ? { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.APPDOCK_CONTROL_TOKEN}`, ...headers }, body: JSON.stringify(body) }
    : { headers });
  return { status: res.status, data: await res.json().catch(() => null), res };
}

test('health answers with app identity and stub flag', async () => {
  const { status, data } = await api('/health');
  assert.equal(status, 200);
  assert.equal(data.ok, true);
  assert.equal(typeof data.stub, 'boolean');
});

test('foreign Host header is refused — localhost only, structurally', async () => {
  // fetch() refuses to override Host, so go to raw node:http for this one.
  const http = require('http');
  const status = await new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: config.port, path: '/health', headers: { Host: 'evil.example.com' } },
      (res) => { res.resume(); resolve(res.statusCode); }
    );
    req.on('error', reject);
    req.end();
  });
  assert.equal(status, 403);
});

test('static UI serves with a CSP; path traversal is contained', async () => {
  const res = await fetch(`${BASE}/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy') || '', /default-src 'self'/);
  const sneaky = await fetch(`${BASE}/..%2f..%2fserver.js`);
  assert.equal(sneaky.status, 404);
});

test('mutations require the per-install control token', async () => {
  const noToken = await fetch(`${BASE}/api/approvals/draft`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ lane: 'local-file', title: 'unauthorized', payload: { filename: 'x', body: 'x' } }),
  });
  assert.equal(noToken.status, 401);
  const wrongToken = await fetch(`${BASE}/api/approvals/draft`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer wrong-token' },
    body: '{}',
  });
  assert.equal(wrongToken.status, 401);
});

test('kv write + read round-trip; GET on a write route does nothing', async () => {
  const write = await api('/api/kv', { key: 'greeting', value: 'hi' });
  assert.equal(write.status, 200);
  const read = await api('/api/data');
  assert.ok(read.data.rows.some((r) => r.key === 'greeting' && r.value === 'hi'));
  const getOnWrite = await fetch(`${BASE}/api/kv`);
  assert.equal(getOnWrite.status, 404, 'write routes must not exist for GET');
});

test('full approval flow over HTTP: draft → approve → execute → verified by read-back', async () => {
  const drafted = await api('/api/approvals/draft', {
    lane: 'local-file', title: 'write hello', payload: { filename: 'hello.txt', body: 'hello world' },
  });
  assert.equal(drafted.status, 200);
  const item = drafted.data.item;
  assert.equal(item.status, 'staged');

  const approved = await api('/api/approvals/approve', { id: item.id, approver: 'tester', hash: item.preview_hash });
  assert.equal(approved.data.item.status, 'approved');

  const executed = await api('/api/approvals/execute', { id: item.id });
  assert.equal(executed.data.item.status, 'sent_verified');
  assert.equal(
    fs.readFileSync(path.join(process.env.APP_DATA_DIR, 'outbox', 'hello.txt'), 'utf8'),
    'hello world'
  );
});

test('STOP file blocks execution through the gate', async () => {
  fs.writeFileSync(path.join(process.env.APP_DATA_DIR, 'STOP'), '');
  const drafted = await api('/api/approvals/draft', {
    lane: 'local-file', title: 'blocked', payload: { filename: 'no.txt', body: 'nope' },
  });
  const item = drafted.data.item;
  await api('/api/approvals/approve', { id: item.id, approver: 'tester', hash: item.preview_hash });
  const executed = await api('/api/approvals/execute', { id: item.id });
  assert.equal(executed.data.item.status, 'failed_preflight');
  assert.match(executed.data.item.status_reason, /STOP/);
  fs.unlinkSync(path.join(process.env.APP_DATA_DIR, 'STOP'));
});
