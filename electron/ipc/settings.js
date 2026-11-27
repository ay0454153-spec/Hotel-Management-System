// electron/ipc/settings.js
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');
const { pinThrottleCheck, pinThrottleFail, pinThrottleReset, findOwnerByPin, getTxnPinHash, pinMatches, hashPin, requireOwnerPin } = require('../utils/pinGuard');
const { actorHasRole, actorPerm, deniedFor } = require('../utils/guard');
const { emitChanged } = require('../utils/events');
const { invalidateStockPools } = require('../../services/excise/ExciseReportService');

// Keys the generic setters must never write — they are gated by their own
// privileged channels (e.g. settings:setNonTpHidden verifies an owner PIN).
// setup_complete + activation data are lifecycle/audit keys — never writable
// through the generic channel regardless of actor.
const PROTECTED_KEYS = new Set([
  'hide_non_tp', 'ledger_alt_visible', 'ledger_alt_prefix',
  'setup_complete', 'activation_key', 'install_date', 'last_seen_date',
  // Cloud agent identity — only the cloud:pair/unpair channels may write.
  'cloud_installation_token', 'cloud_installation_id', 'cloud_paired_at',
  // Data-cycle config — written only via cycle:setConfig (owner PIN gate).
  'cycle_enabled', 'cycle_period_days', 'cycle_scopes',
  'cycle_restart_numbering', 'cycle_last_reset_at',
  // Transaction PIN hash — written only via settings:setTxnPin (owner PIN gate).
  'txn_pin_hash',
  // Lodging ?pos= link — written only via lodgingLink:set (owner-only +
  // URL validation; the token in it grants charge-to-room writes).
  'lodging_link',
]);

// Sensitive reads — never returned to the renderer via settings:get/getAll.
// Activation state is server-internal (license.js); install/last_seen dates
// feed trial logic and are not UI data. The cloud installation token is the
// agent's credential — exposing it to the renderer would leak it to the LAN.
const SENSITIVE_KEYS = new Set([
  'activation_key', 'install_date', 'last_seen_date',
  // Lodging ?pos= credential — the whole URL is the auth token for the
  // charge-to-room LAN lane; written only via lodgingLink:set.
  'lodging_link',
  'cloud_installation_token',
  // bcrypt hash of the transaction PIN — never readable by the renderer.
  'txn_pin_hash',
]);

// Owner-only write scope — payment identity + business identity. A cashier
// can persist UI layout keys (floor_order, table_order) but never re-point
// where UPI money lands or rewrite the licence/identity block. Read scope
// stays open: the renderer loads upi_* for payment QRs and restaurant_* for
// headers — hiding them would break normal POS flow.
const OWNER_WRITE_KEYS = new Set([
  'upi_id', 'upi_payee_name', 'upi_id_2', 'upi_payee_name_2',
  'restaurant_name', 'restaurant_address', 'restaurant_phone',
  'restaurant_email', 'restaurant_gstin',
  // Cloud agent endpoint + on/off — repointing cloud_url would send
  // whitelisted business data to an attacker host; owner-only.
  'cloud_url', 'cloud_enabled',
  // Billing policy — whether sealed-bottle lines charge their 'mrp' tier
  // instead of the menu price. Owner sign-in required; no PIN needed.
  'price_display_mode',
]);
const OWNER_WRITE_PREFIXES = ['excise_'];
function isOwnerWriteKey(key) {
  const k = String(key);
  if (OWNER_WRITE_KEYS.has(k)) return true;
  return OWNER_WRITE_PREFIXES.some(p => k.startsWith(p));
}

// Owner-PIN check — stored pins are bcrypt hashes after migration v61;
// findOwnerByPin still matches legacy plaintext rows.
function ownerPinMatches(db, pin) {
  return !!findOwnerByPin(db, pin);
}

// Transaction-PIN-first check for in-app gates — when the owner has
// configured a txn pin it is the ONLY accepted pin; before that, the
// legacy owner-pin behaviour applies so nothing locks out mid-setup.
function txnPinMatches(db, pin) {
  const hash = getTxnPinHash(db);
  if (hash) return pinMatches(hash, pin);
  return ownerPinMatches(db, pin);
}

function registerSettingsHandlers() {
  ipcMain.handle('settings:getAll', () => {
    const db = getDb();
    const stmt = db.prepare('SELECT key, value FROM settings');
    const rows = [];
    while (stmt.step()) {
      const row = stmt.getAsObject();
      if (SENSITIVE_KEYS.has(String(row.key))) continue;
      rows.push(row);
    }
    stmt.free();
    return Object.fromEntries(rows.map(r => [r.key, r.value]));
  });

  ipcMain.handle('settings:get', (_, key) => {
    if (SENSITIVE_KEYS.has(String(key))) return null;
    const db = getDb();
    const stmt = db.prepare('SELECT value FROM settings WHERE key=?');
    stmt.bind([key]);
    const row = stmt.step() ? stmt.getAsObject() : null;
    stmt.free();
    return row?.value ?? null;
  });

  ipcMain.handle('settings:set', (_, key, value) => {
    const db = getDb();
    try {
      if (PROTECTED_KEYS.has(String(key))) {
        return { success: false, error: 'This setting requires owner PIN verification' };
      }
      // Payment/identity keys are owner-scope — a cashier may persist UI
      // layout (floor_order, table_order) but never re-point UPI or rewrite
      // the restaurant/excise block.
      if (isOwnerWriteKey(key) && !actorHasRole('owner')) {
        return { success: false, code: 'FORBIDDEN', error: 'Owner sign-in required for this setting' };
      }
      const stmt = db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now','localtime'))");
      stmt.run([key, String(value)]);
      stmt.free();
      saveDb();
      // Sell-order default changed — the 30s pool/line caches replay with a
      // stale default otherwise; every pool consumer refreshes immediately.
      if (String(key) === 'pool_default_priority') invalidateStockPools();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('settings:setMany', (_, pairs) => {
    const db = getDb();
    try {
      const sensitive = actorPerm('settings.sensitive');
      const skipped = [];
      const stmt = db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now','localtime'))");
      for (const [key, value] of Object.entries(pairs)) {
        if (PROTECTED_KEYS.has(String(key))) { skipped.push(key); continue; } // privileged channel only
        if (isOwnerWriteKey(key) && sensitive !== 1) { skipped.push(key); continue; }
        stmt.run([key, String(value ?? '')]);
      }
      stmt.free();
      saveDb();
      if (!skipped.includes('pool_default_priority') && Object.prototype.hasOwnProperty.call(pairs, 'pool_default_priority'))
        invalidateStockPools();
      // Fail visibly when every requested key was refused — a silent no-op
      // reads as "saved" on the settings screen.
      if (skipped.length && Object.keys(pairs).every(k => skipped.includes(k))) {
        return { success: false, code: 'FORBIDDEN', error: 'These settings require owner sign-in' };
      }
      return { success: true, skipped };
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
      const matched = txnPinMatches(db, pin);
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
    const deny = deniedFor('settings:setNonTpHidden');
    if (deny) return deny;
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
      const matched = txnPinMatches(db, pin);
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
    const deny = deniedFor('settings:setAltLedgerVisible');
    if (deny) return deny;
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
      const matched = txnPinMatches(db, pin);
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
      // Private-register tables appeared/disappeared — phones, LAN clients
      // and other windows must refresh now, not on their poll.
      emitChanged('ledger-changed');
      emitChanged('tables-changed');
      return { success: true, visible: next === 'true' };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // -------------------------------------------------------------------------
  // Transaction PIN — separate from every login PIN. Once set it becomes the
  // ONLY pin accepted by transaction gates (void, returns, stock correction,
  // resets…); owner login pins stop authorizing those actions.
  //
  // setTxnPin is itself OWNER-PIN gated: only a login-side owner pin can
  // create/rotate the transaction pin. The new pin is rejected if it matches
  // ANY active owner's login pin — a shared value would defeat the separation
  // and let the owner pin keep opening transaction gates.
  // The hash is bcrypt via hashPin (pinMatches reads bcrypt + legacy forms).
  // -------------------------------------------------------------------------
  ipcMain.handle('settings:hasTxnPin', () => {
    try {
      return { success: true, configured: !!getTxnPinHash(getDb()) };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('settings:setTxnPin', (_, { pin, ownerPin } = {}) => {
    const deny = deniedFor('settings:setTxnPin');
    if (deny) return deny;
    const db = getDb();
    const scope = 'txn_pin_set';
    try {
      const gate = requireOwnerPin(db, ownerPin, scope); // owner LOGIN pin — never txn pin
      if (!gate.ok) return { success: false, error: gate.error, lockedFor: gate.lockedFor };
      const p = String(pin || '');
      if (!/^\d{4}$/.test(p)) {
        return { success: false, error: 'Transaction PIN must be exactly 4 digits' };
      }
      // Hard separation rule — refuse any pin an owner logs in with.
      if (findOwnerByPin(db, p)) {
        return { success: false, error: 'Must differ from the owner login PIN' };
      }
      // Also refuse any OTHER active staff login pin — a shared value muddies
      // who-approved-what at audit time.
      const up = db.prepare("SELECT name, pin FROM users WHERE is_active=1 AND role<>'owner'");
      const staff = [];
      while (up.step()) staff.push(up.getAsObject());
      up.free();
      const clash = staff.find(u => pinMatches(u.pin, p));
      if (clash) {
        return { success: false, error: `Must differ from ${clash.name}'s login PIN` };
      }
      const w = db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('txn_pin_hash', ?, datetime('now','localtime'))");
      w.run([hashPin(p)]);
      w.free();
      saveDb();
      emitChanged('settings-changed');
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });
}

module.exports = { registerSettingsHandlers };
