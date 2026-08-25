'use strict';

// Config + data-directory resolution.
//
// Two rules with reasons:
//   1. Config lives beside the app (which may be a cloud-synced folder — that's
//      fine, it's small JSON). Real credentials NEVER go in it: the config holds
//      env-slot NAMES; secret values come only from process.env.
//   2. Data (SQLite) NEVER lives in a cloud-synced folder. WAL files plus a
//      sync client racing the database is a corruption generator. Data defaults
//      to the platform's app-data dir; a cloud-looking override is refused
//      unless explicitly forced.

const fs = require('fs');
const os = require('os');
const path = require('path');

const CLOUD_PATH_HINTS = [/CloudStorage/i, /Google\s?Drive/i, /Dropbox/i, /OneDrive/i, /iCloud/i, /My Drive/i];

function looksCloudSynced(p) {
  return CLOUD_PATH_HINTS.some((re) => re.test(p));
}

function defaultDataDir(appName) {
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', appName);
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), appName);
  return path.join(os.homedir(), '.local', 'share', appName);
}

function loadConfig(appRoot) {
  const configPath = process.env.APP_CONFIG || path.join(appRoot, 'config', 'config.json');
  const samplePath = path.join(appRoot, 'config', 'config.sample.json');
  let raw;
  let stub = false;
  if (fs.existsSync(configPath)) {
    raw = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } else {
    // Stub mode: run with the sample so the app works out of the box; every
    // optional integration must degrade gracefully when its slot is empty.
    raw = JSON.parse(fs.readFileSync(samplePath, 'utf8'));
    stub = true;
  }

  const appName = String(raw.appName || 'appdock-app');
  const port = Number(process.env.APP_PORT || raw.port || 7480);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error(`invalid port: ${port}`);

  let dataDir = process.env.APP_DATA_DIR || raw.dataDir || defaultDataDir(appName);
  dataDir = path.resolve(dataDir.replace(/^~([\\/])/, `${os.homedir()}$1`));
  if (looksCloudSynced(dataDir) && process.env.APP_ALLOW_CLOUD_DATA !== '1') {
    throw new Error(
      `refusing data dir inside a cloud-synced folder: ${dataDir}\n` +
        `SQLite + sync clients corrupt databases. Keep app CODE in the cloud folder if you like; ` +
        `data belongs in ${defaultDataDir(appName)}. Set APP_ALLOW_CLOUD_DATA=1 only if you truly know better.`
    );
  }

  return {
    appName,
    port,
    dataDir,
    dbPath: path.join(dataDir, `${appName}.db`),
    stub,
    approvers: Array.isArray(raw.approvers) && raw.approvers.length ? raw.approvers : null,
    // Env-slot names for optional integrations: values read from process.env at use time.
    envSlots: raw.envSlots || {},
    raw,
  };
}

module.exports = { loadConfig, defaultDataDir, looksCloudSynced };
