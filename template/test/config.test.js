'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { loadConfig, looksCloudSynced, defaultDataDir } = require('../lib/config');

const APP_ROOT = path.join(__dirname, '..');

function withEnv(vars, fn) {
  const prior = {};
  for (const [k, v] of Object.entries(vars)) { prior[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  try { return fn(); } finally {
    for (const [k, v] of Object.entries(prior)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

test('stub mode: no config.json falls back to the sample and says so', () => {
  // The scaffolder renames the app in the sample, so read the expected name
  // from the sample itself rather than hardcoding it.
  const sample = JSON.parse(require('fs').readFileSync(path.join(APP_ROOT, 'config', 'config.sample.json'), 'utf8'));
  const cfg = withEnv({ APP_CONFIG: undefined, APP_DATA_DIR: undefined, APP_PORT: undefined }, () => loadConfig(APP_ROOT));
  assert.equal(cfg.stub, true);
  assert.equal(cfg.appName, sample.appName);
  assert.ok(cfg.dbPath.endsWith(`${sample.appName}.db`));
});

// The rule that protects the shared-Drive deployment: code can live in a
// synced folder, the SQLite database cannot.
test('cloud-synced data dir is refused unless explicitly forced', () => {
  const cloudy = path.join('/Users/someone/Library/CloudStorage/GoogleDrive-x/My Drive/apps/data');
  assert.equal(looksCloudSynced(cloudy), true);
  assert.throws(
    () => withEnv({ APP_DATA_DIR: cloudy, APP_ALLOW_CLOUD_DATA: undefined }, () => loadConfig(APP_ROOT)),
    /cloud-synced/
  );
  const forced = withEnv({ APP_DATA_DIR: cloudy, APP_ALLOW_CLOUD_DATA: '1' }, () => loadConfig(APP_ROOT));
  assert.ok(forced.dataDir.includes('My Drive'));
});

test('local data dirs pass the cloud check', () => {
  assert.equal(looksCloudSynced(defaultDataDir('x')), false);
});

test('port comes from env override and is validated', () => {
  assert.equal(withEnv({ APP_PORT: '18099', APP_DATA_DIR: undefined }, () => loadConfig(APP_ROOT)).port, 18099);
  assert.throws(() => withEnv({ APP_PORT: '80', APP_DATA_DIR: undefined }, () => loadConfig(APP_ROOT)), /invalid port/);
});
