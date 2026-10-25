// electron/lan/config.js
// LAN mode config. A PC is a HOST (default — owns the DB + runs the LAN
// server) or a CLIENT (no local DB; every data call goes to the host).
//
//   %APPDATA%/samindra/mode.json
//     host:   {"mode":"host"}                                  (or no file)
//     client: {"mode":"client","host":"http://192.168.1.5:4077"}
//
// Dev overrides: HBD_MODE=client HBD_HOST=http://ip:4077 HBD_PORT=4077
//
// The client PC needs NOTHING else — same installer, just the mode file.
const fs = require('fs');
const path = require('path');

const DEFAULT_PORT = 4077;
let cached = null;

function readFile(userDataDir) {
  try {
    const p = path.join(userDataDir, 'mode.json');
    if (!fs.existsSync(p)) return {};
    return JSON.parse(fs.readFileSync(p, 'utf8')) || {};
  } catch (_) {
    return {};
  }
}

// appLike = electron `app` (or any object with getPath('userData')). May be
// omitted in non-electron contexts (tests) — env vars still work.
function getConfig(appLike) {
  if (cached) return cached;
  let file = {};
  try { file = readFile(appLike.getPath('userData')); } catch (_) {}
  const mode = (process.env.HBD_MODE || file.mode || 'host').toLowerCase() === 'client' ? 'client' : 'host';
  const port = Number(process.env.HBD_PORT || file.port) || DEFAULT_PORT;
  const host = String(process.env.HBD_HOST || file.host || `http://127.0.0.1:${port}`).replace(/\/+$/, '');
  cached = { mode, host, port };
  return cached;
}

function isClient(appLike) {
  return getConfig(appLike).mode === 'client';
}

function _resetCache() { cached = null; } // tests

module.exports = { getConfig, isClient, DEFAULT_PORT, _resetCache };
