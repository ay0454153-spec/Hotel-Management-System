// electron/ipc/cycle.js
// Periodic data cycle — the client's "every N days: back up, then wipe the
// chosen scopes" feature. Owner picks the period and the keep/wipe checklist
// (persisted as settings). The scheduler only flags a due cycle; the run
// itself always asks for the owner PIN — nothing auto-wipes silently.
//
// Settings (all PROTECTED_KEYS — written only via cycle:setConfig):
//   cycle_enabled            'true'|'false'
//   cycle_period_days        '7'|'15'|'30' (any positive int accepted)
//   cycle_scopes             JSON array of maintenance SCOPES keys
//   cycle_restart_numbering  'true'|'false'
//   cycle_last_reset_at      ISO local datetime, stamped on enable + each run
//
// Never-touch list lives in maintenance.js — this module adds NOTHING new
// to what can be wiped; it only automates the existing scoped reset.

const { ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const { getDb, saveDb, flushDbNow, getDbFilePath } = require('../../database/db');
const { pinThrottleCheck, pinThrottleFail, pinThrottleReset, findOwnerByPin } = require('../utils/pinGuard');
const { deniedFor } = require('../utils/guard');
const { emitChanged } = require('../utils/events');
const { executeReset, SCOPE_ORDER } = require('./maintenance');

// Keep the last N cycle backups — ≈4 months of history at a 15d period.
const CYCLE_BACKUP_KEEP = 8;

function getSetting(db, key) {
  const s = db.prepare('SELECT value FROM settings WHERE key=?');
  s.bind([key]);
  const row = s.step() ? s.getAsObject() : null;
  s.free();
  return row?.value ?? null;
}
function putSetting(db, key, value) {
  const s = db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now','localtime'))");
  s.run([key, String(value)]);
  s.free();
}

function readConfig(db) {
  let scopes = [];
  try {
    const raw = JSON.parse(getSetting(db, 'cycle_scopes') || '[]');
    // Whitelist — never trust stored scope strings.
    scopes = SCOPE_ORDER.filter(k => Array.isArray(raw) && raw.includes(k));
  } catch (_) { scopes = []; }
  const periodDays = Math.max(1, parseInt(getSetting(db, 'cycle_period_days'), 10) || 15);
  const lastResetAt = getSetting(db, 'cycle_last_reset_at') || null;
  const nextDueAt = lastResetAt
    ? new Date(new Date(lastResetAt).getTime() + periodDays * 86400000).toISOString()
    : null; // never enabled yet — clock starts when the owner enables it
  return {
    enabled: getSetting(db, 'cycle_enabled') === 'true',
    periodDays,
    scopes,
    restartNumbering: getSetting(db, 'cycle_restart_numbering') !== 'false',
    lastResetAt,
    nextDueAt,
    due: !!(lastResetAt && nextDueAt && Date.now() >= new Date(nextDueAt).getTime()),
  };
}

// PIN-gated entry shared by setConfig + run. Returns { owner } or an error
// object the handler can return directly.
function pinGate(db, pin, scope) {
  const lockedFor = pinThrottleCheck(scope);
  if (lockedFor > 0) return { error: { success: false, error: `Too many attempts. Try again in ${lockedFor}s` } };
  const owner = findOwnerByPin(db, pin);
  if (!owner) {
    pinThrottleFail(scope);
    return { error: { success: false, error: 'Incorrect PIN' } };
  }
  pinThrottleReset(scope);
  return { owner };
}

// Backup → wipe → stamp. Returns { deleted, backupPath }. Throws on failure —
// the backup is mandatory; if the copy fails nothing is deleted.
function runCycleReset(db) {
  const cfg = readConfig(db);
  if (cfg.scopes.length === 0) throw new Error('No reset scopes configured');

  // ── Reconciliation interlock (Phase 4) ──
  // The 15-day reconciliation is a NON-destructive period model. If it is
  // enabled, the destructive scopes that would erase the very history it
  // reports on must not run — and bill numbering must never restart. The
  // only escape is an explicit archive-gated override set by an operator
  // after a VERIFIED cloud archive exists ('cycle_allow_destructive').
  const reconOn = getSetting(db, 'recon_enabled') === 'true';
  if (reconOn) {
    const destructive = cfg.scopes.filter(s => ['bills', 'orders', 'customers', 'shifts'].includes(s));
    const override = getSetting(db, 'cycle_allow_destructive') === 'true';
    if (!override && (destructive.length > 0 || cfg.restartNumbering)) {
      throw new Error(
        'Data Cycle blocked: reconciliation is enabled. Destructive scopes ' +
        `(${destructive.join(', ') || 'none'}) and bill-number resets cannot run ` +
        'while the non-destructive period model is active.'
      );
    }
  }

  flushDbNow();
  const dbPath = getDbFilePath();
  const backupDir = path.join(path.dirname(dbPath), 'backups');
  if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const backupPath = path.join(backupDir, `samindra-cycle-${ts}.db`);
  fs.copyFileSync(dbPath, backupPath);

  const deleted = executeReset(db, cfg.scopes, cfg.restartNumbering);

  const nowIso = new Date().toISOString().slice(0, 19).replace('T', ' ');
  putSetting(db, 'cycle_last_reset_at', nowIso);
  saveDb();

  // Rotate: keep only the newest CYCLE_BACKUP_KEEP cycle backups.
  try {
    const cyc = fs.readdirSync(backupDir)
      .filter(f => f.startsWith('samindra-cycle-') && f.endsWith('.db'))
      .sort(); // ISO timestamp names sort chronologically
    for (const old of cyc.slice(0, Math.max(0, cyc.length - CYCLE_BACKUP_KEEP))) {
      try { fs.unlinkSync(path.join(backupDir, old)); } catch (_) {}
    }
  } catch (_) { /* pruning is best-effort */ }

  return { deleted, backupPath };
}

function registerCycleHandlers() {
  // Read-only status for the /backup card + dashboard banner. Any signed-in
  // user may see "cycle due" — it is a nudge to fetch the owner, not a secret.
  ipcMain.handle('cycle:status', () => {
    const deny = deniedFor('cycle:status');
    if (deny) return deny;
    try { return { success: true, ...readConfig(getDb()) }; }
    catch (e) { return { success: false, error: e.message }; }
  });

  // PIN-gated config write — the client's keep/wipe checklist + period.
  ipcMain.handle('cycle:setConfig', (_, { pin, enabled, periodDays, scopes, restartNumbering } = {}) => {
    const deny = deniedFor('cycle:setConfig');
    if (deny) return deny;
    const db = getDb();
    try {
      const gate = pinGate(db, pin, 'cycle_config');
      if (gate.error) return gate.error;

      const cleanScopes = SCOPE_ORDER.filter(k => Array.isArray(scopes) && scopes.includes(k));
      if (enabled && cleanScopes.length === 0) {
        return { success: false, error: 'Pick at least one data group to clear each cycle' };
      }
      const days = Math.max(1, parseInt(periodDays, 10) || 15);

      putSetting(db, 'cycle_enabled', enabled ? 'true' : 'false');
      putSetting(db, 'cycle_period_days', String(days));
      putSetting(db, 'cycle_scopes', JSON.stringify(cleanScopes));
      putSetting(db, 'cycle_restart_numbering', restartNumbering ? 'true' : 'false');
      // Enabling with no prior run: the clock starts now — the first cycle
      // becomes due `days` from today, not immediately.
      if (enabled && !getSetting(db, 'cycle_last_reset_at')) {
        putSetting(db, 'cycle_last_reset_at', new Date().toISOString().slice(0, 19).replace('T', ' '));
      }
      saveDb();
      emitChanged('cycle-changed', readConfig(db));
      return { success: true, ...readConfig(db) };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // PIN-gated run — backup first (mandatory), then wipe the configured
  // scopes, then stamp. Also the manual "Run cycle now" path.
  ipcMain.handle('cycle:run', (_, { pin } = {}) => {
    const deny = deniedFor('cycle:run');
    if (deny) return deny;
    const db = getDb();
    try {
      const gate = pinGate(db, pin, 'cycle_run');
      if (gate.error) return gate.error;
      const { deleted, backupPath } = runCycleReset(db);
      const total = Object.values(deleted).reduce((a, b) => a + b, 0);
      emitChanged('cycle-changed', readConfig(db));
      return { success: true, deleted, total, backup: backupPath };
    } catch (e) { return { success: false, error: e.message }; }
  });
}

// Hourly due-check on the host. Due never runs anything — it only pings the
// renderer (dashboard banner + /backup badge) so the owner comes and
// confirms with their PIN. Call once after initDb on the host path.
function startCycleScheduler() {
  const check = () => {
    try {
      const cfg = readConfig(getDb());
      if (cfg.enabled && cfg.due) emitChanged('cycle-due', cfg);
    } catch (_) { /* db not ready / client mode */ }
  };
  check();
  const t = setInterval(check, 60 * 60 * 1000);
  if (t.unref) t.unref();
}

module.exports = { registerCycleHandlers, startCycleScheduler, readConfig, runCycleReset };
