// electron/cloud/config.js
// Cloud agent configuration — everything lives in the local `settings`
// table so it survives restarts and travels with the installation's DB.
// The token rows are marked SENSITIVE/PROTECTED in ipc/settings.js so the
// generic renderer channels can neither read nor overwrite them.
const { getDb, saveDb } = require('../../database/db');

const KEY = {
  enabled: 'cloud_enabled',
  url: 'cloud_url',
  installationId: 'cloud_installation_id',
  token: 'cloud_installation_token',
  pairedAt: 'cloud_paired_at',
};

// Default endpoint — the live Supabase project (Phase-1 backend, verified
// 2026-10-27 end-to-end). The portal domain takes over the same contract
// later — the agent only needs `cloud_url` re-pointed, no code change.
const DEFAULT_URL = 'https://ysiqebkcgadadzdtgynz.supabase.co';

// Supabase project binding (set by owner at project creation 2026-10-27).
// The anon key is PUBLIC by design — Supabase RLS blocks every table;
// the only access path is the SECURITY DEFINER agent RPCs which validate
// the installation token themselves. Never put the service_role key here.
const SUPABASE_URL = 'https://ysiqebkcgadadzdtgynz.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_8xg0-HjRovFnMAVWRN60Jg_e-39cXmt';

// Endpoint allowlist — a tampered cloud_url must never be able to point
// the agent (and its backups/credentials) at an arbitrary host. Owners can
// extend via settings.cloud_allowed_hosts (comma-separated hostnames).
const DEFAULT_ALLOWED_HOSTS = [
  'ysiqebkcgadadzdtgynz.supabase.co',
  'hotelbardost.com',
  'www.hotelbardost.com',
  'api.hotelbardost.com',
];

function allowedHosts() {
  try {
    const extra = readSetting('cloud_allowed_hosts');
    const list = String(extra || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    return new Set([...DEFAULT_ALLOWED_HOSTS, ...list]);
  } catch (_) { return new Set(DEFAULT_ALLOWED_HOSTS); }
}

function hostOf(url) {
  try { return new URL(String(url || '')).hostname.toLowerCase(); } catch (_) { return null; }
}

function isAllowedEndpoint(url) {
  const h = hostOf(url);
  return !!h && allowedHosts().has(h);
}

// Which backend shape the configured URL uses. 'supabase' => PostgREST RPC;
// anything else => the generic /agent/* HTTP contract (portal/Vercel).
function backendFor(url) {
  return /\.supabase\.co$/i.test(String(url || '').replace(/\/+$/, '')) ? 'supabase' : 'agent-http';
}

function readSetting(key) {
  try {
    const db = getDb();
    const stmt = db.prepare('SELECT value FROM settings WHERE key=?');
    stmt.bind([key]);
    const row = stmt.step() ? stmt.getAsObject() : null;
    stmt.free();
    return row?.value ?? null;
  } catch (_) { return null; }
}

function writeSetting(key, value) {
  const db = getDb();
  const stmt = db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now','localtime'))");
  stmt.run([key, String(value ?? '')]);
  stmt.free();
  saveDb();
}

function getConfig() {
  // Env override for dev/test wiring — no settings-row writes needed.
  const url = (process.env.HBD_CLOUD_URL || readSetting(KEY.url) || DEFAULT_URL).replace(/\/+$/, '');
  const backend = backendFor(url);
  return {
    enabled: readSetting(KEY.enabled) === 'true',
    url,
    endpointAllowed: isAllowedEndpoint(url),
    backend,
    // Safe to expose (anon key is public). Supabase mode always; agent-http
    // mode too when the URL's ORIGIN is the project itself — the edge-function
    // endpoint (…/functions/v1/agent-ws) still reaches the archive/frame/
    // approval RPCs on the same host.
    apiKey: backend === 'supabase' || /\.supabase\.co$/i.test(hostOf(url) || '')
      ? (process.env.HBD_CLOUD_API_KEY || SUPABASE_ANON_KEY)
      : null,
    installationId: readSetting(KEY.installationId),
    token: readSetting(KEY.token),
    pairedAt: readSetting(KEY.pairedAt),
    paired: !!readSetting(KEY.token),
  };
}

function setPaired({ installationId, token }) {
  writeSetting(KEY.installationId, installationId);
  writeSetting(KEY.token, token);
  writeSetting(KEY.pairedAt, new Date().toISOString());
}

function clearPairing() {
  writeSetting(KEY.installationId, '');
  writeSetting(KEY.token, '');
  writeSetting(KEY.pairedAt, '');
}

function setEnabled(on) { writeSetting(KEY.enabled, on ? 'true' : 'false'); }
function setUrl(url) { writeSetting(KEY.url, String(url || '').trim()); }

module.exports = { getConfig, setPaired, clearPairing, setEnabled, setUrl, DEFAULT_URL, SUPABASE_URL, SUPABASE_ANON_KEY, backendFor };
