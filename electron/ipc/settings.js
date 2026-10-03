// electron/ipc/settings.js
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');

// Keys the generic setters must never write — they are gated by their own
// privileged channels (e.g. settings:setNonTpHidden verifies an owner PIN).
const PROTECTED_KEYS = new Set(['hide_non_tp', 'ledger_alt_visible', 'ledger_alt_prefix']);

// Server-side PIN attempt throttle for privileged setters — the renderer
// lockout is cosmetic only; DevTools can call IPC directly.
const pinAttempts = new Map(); // scopeKey -> { fails, lockedUntil }
function pinThrottleCheck(scope) {
  const rec = pinAttempts.get(scope);
  if (rec && rec.lockedUntil && Date.now() < rec.lockedUntil) {
    return Math.ceil((rec.lockedUntil - Date.now()) / 1000);
  }
  return 0;
}
function pinThrottleFail(scope) {
  const rec = pinAttempts.get(scope) || { fails: 0, lockedUntil: 0 };
  rec.fails += 1;
  if (rec.fails >= 5) { rec.fails = 0; rec.lockedUntil = Date.now() + 30000; }
  pinAttempts.set(scope, rec);
}
function pinThrottleReset(scope) { pinAttempts.delete(scope); }

function registerSettingsHandlers() {
  ipcMain.handle('settings:getAll', () => {
    const db = getDb();
    const stmt = db.prepare('SELECT key, value FROM settings');
    const rows = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    stmt.free();
    return Object.fromEntries(rows.map(r => [r.key, r.value]));
  });

  ipcMain.handle('settings:get', (_, key) => {
    const db = getDb();
    const stmt = db.prepare('SELECT value FROM settings WHERE key=?');
    stmt.bind([key]);
    const row = stmt.getAsObject();
    stmt.free();
    return row?.value ?? null;
  });

  ipcMain.handle('settings:set', (_, key, value) => {
    const db = getDb();
    try {
      if (PROTECTED_KEYS.has(String(key))) {
        return { success: false, error: 'This setting requires owner PIN verification' };
      }
      const stmt = db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now','localtime'))");
      stmt.run([key, String(value)]);
      stmt.free();
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('settings:setMany', (_, pairs) => {
    const db = getDb();
    try {
      const stmt = db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now','localtime'))");
      for (const [key, value] of Object.entries(pairs)) {
        if (PROTECTED_KEYS.has(String(key))) continue; // silent skip — privileged channel only
        stmt.run([key, String(value ?? '')]);
      }
      stmt.free();
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Owner PIN verification with no side effects — used by the hidden
  // version-tap gesture to UNLOCK the Advanced panel. The gate must prove the
  // PIN without writing any flag; the per-row buttons toggle afterwards.
  ipcMain.handle('settings:verifyPin', (_, { pin } = {}) => {
    const db = getDb();
    const scope = 'advanced_gate';
    try {
      const lockedFor = pinThrottleCheck(scope);
      if (lockedFor > 0) {
        return { success: false, error: `Too many attempts. Try again in ${lockedFor}s`, lockedFor };
      }
      if (!/^\d{4}$/.test(String(pin || ''))) {
        pinThrottleFail(scope);
        return { success: false, error: 'Incorrect PIN' };
      }
      const stmt = db.prepare("SELECT id, pin FROM users WHERE role='owner' AND is_active=1");
      const owners = [];
      while (stmt.step()) owners.push(stmt.getAsObject());
      stmt.free();
      if (owners.length === 0) return { success: false, error: 'No owner account found' };
      const matched = owners.some(o => o.pin && String(o.pin) === String(pin));
      if (!matched) {
        pinThrottleFail(scope);
        return { success: false, error: 'Incorrect PIN' };
      }
      pinThrottleReset(scope);
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Owner-only, PIN-gated toggle for Non-TP (direct purchase) visibility.
  // The renderer sends ONLY the pin — role is never trusted from the caller;
  // the pin itself must match an active owner account. Toggles the flag
  // server-side and returns the new state.
  ipcMain.handle('settings:setNonTpHidden', (_, { pin } = {}) => {
    const db = getDb();
    const scope = 'non_tp_hidden';
    try {
      const lockedFor = pinThrottleCheck(scope);
      if (lockedFor > 0) {
        return { success: false, error: `Too many attempts. Try again in ${lockedFor}s`, lockedFor };
      }
      if (!/^\d{4}$/.test(String(pin || ''))) {
        pinThrottleFail(scope);
        return { success: false, error: 'Incorrect PIN' };
      }
      const stmt = db.prepare("SELECT id, pin FROM users WHERE role='owner' AND is_active=1");
      const owners = [];
      while (stmt.step()) owners.push(stmt.getAsObject());
      stmt.free();
      if (owners.length === 0) return { success: false, error: 'No owner account found' };
      const matched = owners.some(o => o.pin && String(o.pin) === String(pin));
      if (!matched) {
        pinThrottleFail(scope);
        return { success: false, error: 'Incorrect PIN' };
      }
      pinThrottleReset(scope);

      const cur = db.prepare("SELECT value FROM settings WHERE key='hide_non_tp'");
      let current = 'false';
      if (cur.step()) current = cur.getAsObject().value;
      cur.free();
      const next = current === 'true' ? 'false' : 'true';
      const w = db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('hide_non_tp', ?, datetime('now','localtime'))");
      w.run([next]);
      w.free();
      saveDb();
      return { success: true, hidden: next === 'true' };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Owner-only, PIN-gated toggle for the alt billing register's visibility.
  // ON = the dedicated tables appear on POS and alt bills show in history;
  // OFF = every alt row is filtered server-side. Refuses to turn OFF while
  // any alt order is still open/held/billed — a hidden unpaid bill would
  // strand its table.
  ipcMain.handle('settings:setAltLedgerVisible', (_, { pin } = {}) => {
    const db = getDb();
    const scope = 'ledger_alt';
    try {
      const lockedFor = pinThrottleCheck(scope);
      if (lockedFor > 0) {
        return { success: false, error: `Too many attempts. Try again in ${lockedFor}s`, lockedFor };
      }
      if (!/^\d{4}$/.test(String(pin || ''))) {
        pinThrottleFail(scope);
        return { success: false, error: 'Incorrect PIN' };
      }
      const stmt = db.prepare("SELECT id, pin FROM users WHERE role='owner' AND is_active=1");
      const owners = [];
      while (stmt.step()) owners.push(stmt.getAsObject());
      stmt.free();
      if (owners.length === 0) return { success: false, error: 'No owner account found' };
      const matched = owners.some(o => o.pin && String(o.pin) === String(pin));
      if (!matched) {
        pinThrottleFail(scope);
        return { success: false, error: 'Incorrect PIN' };
      }
      pinThrottleReset(scope);

      const cur = db.prepare("SELECT value FROM settings WHERE key='ledger_alt_visible'");
      let current = 'false';
      if (cur.step()) current = cur.getAsObject().value;
      cur.free();
      const next = current === 'true' ? 'false' : 'true';

      // Off-guard: an open alt order hidden mid-service would leave its
      // table unreachable. Unpaid-but-closed (khata pending) bills are fine —
      // they hide and stay collectable when the mode is back on.
      if (next === 'false') {
        try {
          const open = db.prepare("SELECT COUNT(*) AS c FROM orders WHERE ledger = 1 AND status IN ('open','held','billed')");
          open.step();
          const count = Number(open.getAsObject().c) || 0;
          open.free();
          if (count > 0) {
            return { success: false, code: 'ALT_OPEN_ORDERS', count, error: `${count} bill${count !== 1 ? 's' : ''} still open` };
          }
        } catch (_) { /* ledger column absent on pre-44 schemas */ }
      }

      const w = db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('ledger_alt_visible', ?, datetime('now','localtime'))");
      w.run([next]);
      w.free();
      saveDb();
      return { success: true, visible: next === 'true' };
    } catch (e) { return { success: false, error: e.message }; }
  });
}

module.exports = { registerSettingsHandlers };
