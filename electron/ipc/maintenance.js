// electron/ipc/maintenance.js
// Selective data reset — owner-PIN-gated, backup-first, scope-whitelisted.
// NEVER touches: inventory_items, stock_movements, purchases, purchase_items,
// suppliers, menu_*, categories, recipes, tax_*, settings, scm_code_map,
// owner users, schema_version. (Excise register replays stock_movements —
// wiping purchases/movements would silently rewrite statutory history.)

const { ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const { getDb, saveDb, flushDbNow, getDbFilePath, getDbHealth } = require('../../database/db');
const { visClause } = require('../utils/ledger');
const { pinThrottleCheck, pinThrottleFail, pinThrottleReset } = require('../utils/pinGuard');
const { verifyPinAgainst } = require('../utils/pinCrypto');
const { deniedFor } = require('../utils/guard');

// Pin is the auth — role/userId claims from the renderer are never trusted.
// Stored pins are bcrypt hashes after migration v61; verifyPinAgainst still
// accepts legacy plaintext rows so nothing locks out mid-migration.
function verifyOwnerPin(db, pin) {
  if (!/^\d{4}$/.test(String(pin || ''))) return false;
  const stmt = db.prepare("SELECT pin FROM users WHERE role='owner' AND is_active=1");
  const owners = [];
  while (stmt.step()) owners.push(stmt.getAsObject());
  stmt.free();
  return owners.length > 0 && verifyPinAgainst(owners.map(o => o.pin), pin);
}

// Scope → delete list in FK-safe child-first order. Explicit deletes — we do
// not rely on ON DELETE CASCADE firing in sql.js.
const SCOPES = {
  bills:     ['legacy_payment_reviews', 'legacy_anomalies', 'payments', 'bill_items', 'bills'],
  orders:    ['bar_order_items', 'bar_orders', 'kot_items', 'kot_tickets', 'order_items', 'orders'],
  customers: ['customers', 'customer_groups'],
  expenses:  ['expenses'],
  shifts:    ['shifts'],
  staff:     [],   // special-cased: DELETE FROM users WHERE role<>'owner'
  layout:    ['tables'],
};
const SCOPE_ORDER = ['bills', 'orders', 'expenses', 'shifts', 'customers', 'staff', 'layout'];

function tableExists(db, name) {
  const s = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?");
  s.bind([name]);
  const exists = s.step();
  s.free();
  return exists;
}
function count(db, table) {
  const s = db.prepare(`SELECT COUNT(*) c FROM ${table}`);
  s.bind([]);
  const c = s.step() ? s.getAsObject().c : 0;
  s.free();
  return c;
}
function one(db, sql, params = []) {
  const s = db.prepare(sql);
  s.bind(params);
  const r = s.step() ? s.getAsObject() : null;
  s.free();
  return r;
}

// Delete the picked scopes inside one transaction — shared by the manual
// Reset Center (admin:resetData) and the scheduled data cycle (cycle:run).
// `picked` must already be whitelisted against SCOPE_ORDER.
function executeReset(db, picked, restartNumbering) {
  const deleted = {};
  db.exec('BEGIN');
  try {
    for (const key of picked) {
      if (key === 'staff') {
        db.exec("DELETE FROM users WHERE role <> 'owner'");
        deleted.users = one(db, 'SELECT changes() c')?.c ?? 0;
        continue;
      }
      for (const t of SCOPES[key]) {
        if (!tableExists(db, t)) continue;
        db.exec(`DELETE FROM ${t}`);
        deleted[t] = one(db, 'SELECT changes() c')?.c ?? 0;
      }
    }
    if (restartNumbering && picked.includes('bills')) {
      if (tableExists(db, 'bill_sequences')) db.exec('DELETE FROM bill_sequences');
      db.exec("DELETE FROM sqlite_sequence WHERE name IN ('bills','orders')");
      deleted.bill_sequences = one(db, 'SELECT changes() c')?.c ?? 0;
    }
    db.exec('COMMIT');
    // Reset may have wiped stock_movements — cached pools would be stale.
    try { require('../../services/excise/ExciseReportService').invalidateStockPools(); } catch (_) {}
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return deleted;
}

function registerMaintenanceHandlers() {
  // DB health snapshot for the Settings chip — file size + last flush time.
  // Read-only diagnostics; not LAN-reachable (lan:false in operations.js).
  ipcMain.handle('db:health', () => ({ success: true, ...getDbHealth() }));

  // Live counts per scope + warnings. No auth — row counts aren't sensitive.
  ipcMain.handle('admin:resetPreview', (_, _scopeKeys = []) => {
    const deny = deniedFor('admin:resetPreview');
    if (deny) return deny;
    const db = getDb();
    const scopes = {};
    for (const [key, tables] of Object.entries(SCOPES)) {
      if (key === 'staff') {
        scopes.staff = { count: count(db, 'users'), detail: `users (non-owner: ${one(db, "SELECT COUNT(*) c FROM users WHERE role<>'owner'")?.c ?? 0})` };
        continue;
      }
      let n = 0;
      const parts = [];
      for (const t of tables) {
        if (!tableExists(db, t)) continue;
        const c = count(db, t);
        n += c;
        parts.push(`${t}: ${c}`);
      }
      scopes[key] = { count: n, detail: parts.join(' · ') };
    }
    return {
      scopes,
      warnings: {
        openOrders: one(db, `SELECT COUNT(*) c FROM orders WHERE status='open' ${visClause(db, 'orders')}`)?.c ?? 0,
        unpaidBills: one(db, `SELECT COUNT(*) c FROM bills WHERE paid_at IS NULL AND is_voided=0 ${visClause(db, 'bills')}`)?.c ?? 0,
        openShifts: one(db, 'SELECT COUNT(*) c FROM shifts WHERE closing_time IS NULL')?.c ?? 0,
      },
    };
  });

  ipcMain.handle('admin:resetData', (_, { pin, scopes, restartNumbering } = {}) => {
    const deny = deniedFor('admin:resetData');
    if (deny) return deny;
    const db = getDb();
    const scope = 'reset_data';
    try {
      const lockedFor = pinThrottleCheck(scope);
      if (lockedFor > 0) {
        return { success: false, error: `Too many attempts. Try again in ${lockedFor}s` };
      }
      if (!verifyOwnerPin(db, pin)) {
        pinThrottleFail(scope);
        return { success: false, error: 'Incorrect PIN' };
      }
      pinThrottleReset(scope);

      const picked = SCOPE_ORDER.filter(k => Array.isArray(scopes) && scopes.includes(k));
      if (picked.length === 0) return { success: false, error: 'No data selected' };

      // Mandatory backup BEFORE any delete — flush in-memory DB to disk
      // first so the copied file reflects current state.
      flushDbNow();
      const dbPath = getDbFilePath();
      const backupDir = path.join(path.dirname(dbPath), 'backups');
      if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
      const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const backupPath = path.join(backupDir, `samindra-pre-reset-${ts}.db`);
      fs.copyFileSync(dbPath, backupPath);

      const deleted = executeReset(db, picked, restartNumbering);
      saveDb();
      return { success: true, deleted, backup: backupPath };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });
}

module.exports = { registerMaintenanceHandlers, executeReset, SCOPES, SCOPE_ORDER, tableExists };
