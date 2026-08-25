#!/usr/bin/env node
'use strict';

// Zero-dependency localhost app server. The security posture is structural:
//   - binds 127.0.0.1 only; a Host-header check refuses DNS-rebinding tricks
//   - every write route is an explicit `POST` guard in one visible chain — the
//     read-only surface is auditable by reading this file, not middleware config
//   - all outward actions go through the approval queue; there is no other
//     write path to the outside world
//
// Replace the /api/data handler and register your lanes; leave the shape alone.

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { loadConfig } = require('./lib/config');
const { openDatabase } = require('./db/lib');
const { migrate, audit } = require('./db/migrations');
const { createQueue } = require('./approvals/queue');

const APP_ROOT = __dirname;
const config = loadConfig(APP_ROOT);
fs.mkdirSync(config.dataDir, { recursive: true });
const controlToken = loadControlToken(config);
const db = openDatabase(config.dbPath);
migrate(db);

// ---------------------------------------------------------------- lanes
// Register one adapter per outward channel. The template ships a single
// example lane that "sends" by writing a file into the data dir — replace it.
// auto-execution is deliberately absent: a human approves, then executes.
const adapters = {
  'local-file': {
    validate: (p) => (p && p.filename && p.body ? { ok: true } : { ok: false, errors: ['filename and body required'] }),
    renderPreview: (p) => `write ${p.filename}\n---\n${p.body}`,
    execute: async (item) => {
      const outDir = path.join(config.dataDir, 'outbox');
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, path.basename(item.payload.filename)), item.payload.body, 'utf8');
    },
    // Read-back verification over the same channel it wrote — hence
    // 'same-channel', which the capability floor treats as stage-only.
    verify: async (item) => {
      const p = path.join(config.dataDir, 'outbox', path.basename(item.payload.filename));
      if (!fs.existsSync(p)) return 'unconfirmed';
      return fs.readFileSync(p, 'utf8') === item.payload.body ? 'confirmed' : 'unconfirmed';
    },
    verifyStrength: 'same-channel',
  },
};

// The outbound gate: the one chokepoint every execute passes. Extend with your
// own rails (recipient allowlists, quiet hours, kill conditions).
const STOP_FILE = path.join(config.dataDir, 'STOP');
const gate = () => (fs.existsSync(STOP_FILE) ? { allowed: false, reason: 'STOP file present' } : { allowed: true });

const queue = createQueue({ db, adapters, gate, approvers: config.approvers });

// ---------------------------------------------------------------- helpers
const MAX_BODY = 1024 * 1024;
function loadControlToken(appConfig) {
  const fromEnv = process.env.APPDOCK_CONTROL_TOKEN;
  if (fromEnv) {
    if (Buffer.byteLength(fromEnv) < 32) throw new Error('APPDOCK_CONTROL_TOKEN must be at least 32 bytes');
    return fromEnv;
  }
  const tokenPath = path.join(appConfig.dataDir, '.appdock-control-token');
  if (!fs.existsSync(tokenPath)) {
    fs.writeFileSync(tokenPath, `${crypto.randomBytes(32).toString('base64url')}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  }
  try { fs.chmodSync(tokenPath, 0o600); } catch { /* best effort on filesystems without POSIX modes */ }
  const token = fs.readFileSync(tokenPath, 'utf8').trim();
  if (Buffer.byteLength(token) < 32) throw new Error(`control token at ${tokenPath} is too short; delete it and restart`);
  return token;
}

function authorized(req) {
  const bearer = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i)?.[1];
  const supplied = bearer || String(req.headers['x-appdock-token'] || '');
  const expectedBytes = Buffer.from(controlToken);
  const suppliedBytes = Buffer.from(supplied);
  return suppliedBytes.length === expectedBytes.length && crypto.timingSafeEqual(suppliedBytes, expectedBytes);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (c) => {
      body += c;
      if (body.length > MAX_BODY) { reject(new Error('body too large')); req.destroy(); }
    });
    req.on('end', () => {
      try { resolve(body ? JSON.parse(body) : {}); } catch { reject(new Error('invalid JSON')); }
    });
  });
}
function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
function serveStatic(res, relPath) {
  const safe = path.normalize(relPath).replace(/^(\.\.[\\/])+/, '');
  const file = path.join(APP_ROOT, 'web', safe);
  if (!file.startsWith(path.join(APP_ROOT, 'web')) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); res.end('not found'); return;
  }
  res.writeHead(200, {
    'content-type': MIME[path.extname(file)] || 'application/octet-stream',
    'content-security-policy': "default-src 'self'; img-src 'self' data:",
  });
  fs.createReadStream(file).pipe(res);
}

// ---------------------------------------------------------------- router
const server = http.createServer(async (req, res) => {
  const host = String(req.headers.host || '').split(':')[0];
  if (host !== '127.0.0.1' && host !== 'localhost') { json(res, 403, { error: 'localhost only' }); return; }
  const u = new URL(req.url, `http://${req.headers.host}`);

  try {
    if (u.pathname.startsWith('/api/') && req.method !== 'GET' && !authorized(req)) {
      res.setHeader('www-authenticate', 'Bearer realm="appdock-control"');
      return json(res, 401, { error: 'control token required for mutations' });
    }

    // reads ------------------------------------------------------------
    if (u.pathname === '/health') return json(res, 200, { ok: true, app: config.appName, stub: config.stub });
    if (u.pathname === '/api/data') {
      // Replace with your app's read model.
      const rows = db.prepare('SELECT key, value, updated_at FROM kv ORDER BY key').all();
      return json(res, 200, { ok: true, rows });
    }
    if (u.pathname === '/api/approvals') return json(res, 200, { ok: true, items: queue.list(u.searchParams.get('status')) });

    // writes: every one an explicit POST guard --------------------------
    if (u.pathname === '/api/approvals/draft' && req.method === 'POST') {
      const b = await readJson(req);
      return json(res, 200, { ok: true, item: queue.stage(queue.draft(b.lane, b.title, b.payload).id) });
    }
    if (u.pathname === '/api/approvals/approve' && req.method === 'POST') {
      const b = await readJson(req);
      return json(res, 200, { ok: true, item: queue.approve(b.id, { approver: b.approver, hash: b.hash }) });
    }
    if (u.pathname === '/api/approvals/execute' && req.method === 'POST') {
      const b = await readJson(req);
      return json(res, 200, { ok: true, item: await queue.execute(b.id) });
    }
    if (u.pathname === '/api/approvals/reject' && req.method === 'POST') {
      const b = await readJson(req);
      return json(res, 200, { ok: true, item: queue.reject(b.id, b.reason || '') });
    }
    if (u.pathname === '/api/approvals/resolve' && req.method === 'POST') {
      const b = await readJson(req);
      return json(res, 200, { ok: true, item: queue.resolve(b.id, { resolver: b.resolver, note: b.note }) });
    }
    if (u.pathname === '/api/kv' && req.method === 'POST') {
      const b = await readJson(req);
      if (!b.key) return json(res, 400, { error: 'key required' });
      db.prepare("INSERT INTO kv (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
        .run(String(b.key), String(b.value ?? ''));
      audit(db, 'kv:set', '', String(b.key));
      return json(res, 200, { ok: true });
    }

    // static -----------------------------------------------------------
    if (u.pathname === '/') return serveStatic(res, 'index.html');
    return serveStatic(res, u.pathname.slice(1));
  } catch (err) {
    return json(res, 400, { error: err.message });
  }
});

if (require.main === module) {
  server.listen(config.port, '127.0.0.1', () => {
    console.log(`[${config.appName}] http://127.0.0.1:${config.port} data=${config.dataDir} db=${db.engine}${config.stub ? ' (stub config)' : ''}`);
    if (!process.env.APPDOCK_CONTROL_TOKEN) {
      console.log(`[${config.appName}] mutation token: ${path.join(config.dataDir, '.appdock-control-token')} (mode 0600 where supported)`);
    }
  });
}

module.exports = { server, config, db, queue };
