// tests/report-perms.test.js
// Regression coverage for the field-level permission gates added to
// settings:setMany / menu:updateItem / inventory:update — they call
// actorPerm() from utils/guard. A missing import previously made every
// call throw ReferenceError inside the try/catch and return
// {success:false} for ALL users including the owner — invisible to
// `node --check`. These tests would have caught it.
// Also covers the reports:* gate keys the Reports hub now uses to hide
// tiles the actor can't open.
const Module = require('module');
const fs = require('fs');
const path = require('path');
const { getSql } = require('./db-helpers');
const { setActor } = require('../electron/utils/session');
const { MIGRATIONS } = require('../database/phase1_foundation_migrations');
const { MIGRATIONS: PHASE5_MIGRATIONS } = require('../database/phase5_purchase_migrations');

const handlers = {};
let currentDb = null;

const originalRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'electron') {
    return {
      ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } },
      app: { getPath: () => require('os').tmpdir(), isPackaged: false },
      BrowserWindow: class {},
      dialog: {},
    };
  }
  if (id === '../../database/db') {
    return { getDb: () => currentDb, saveDb: () => {}, flushDbNow: () => {} };
  }
  return originalRequire.apply(this, arguments);
};

require('../electron/ipc/settings').registerSettingsHandlers();
require('../electron/ipc/reports').registerReportsHandlers();
require('../electron/ipc/menu').registerMenuHandlers();
require('../electron/ipc/inventory').registerInventoryHandlers();

const invoke = (channel, ...args) => handlers[channel](null, ...args);

describe('perm-gated channels — actorPerm regression', () => {
  let menuItemId;
  let invItemId;

  beforeAll(async () => {
    const SQL = await getSql();
    const fixture = path.resolve(__dirname, 'fixtures', 'v1-production-style', 'fixture.db');
    const db = new SQL.Database(fs.readFileSync(fixture));
    MIGRATIONS[0].up(db);
    for (const m of PHASE5_MIGRATIONS) m.up(db);
    require('./_fixturePatch').patchFixtureSchema(db);
    // inventory:update reads these columns before reaching the MRP gate —
    // the fixture predates them, so patch them or the test asserts a schema
    // error instead of the permission path.
    for (const col of ['store_par REAL', 'purchase_unit TEXT', 'consumption_unit TEXT', 'conversion_qty REAL']) {
      try { db.run(`ALTER TABLE inventory_items ADD COLUMN ${col}`); } catch (_) { /* already there */ }
    }
    // effectivePerm reads users.permissions from the DB row — overrides
    // only work against a real row, not the session actor (which carries
    // just id/role). The v106 column isn't in the test migration chain —
    // add it, then seed user 99 (cashier preset + screen.reports override).
    try { db.run('ALTER TABLE users ADD COLUMN permissions TEXT'); } catch (_) { /* already there */ }
    try {
      db.run(`INSERT INTO users (id, name, email, password_hash, role, permissions) VALUES (99, 'Restricted Cashier', 'rc@test.local', 'x', 'cashier', ?)`,
        [JSON.stringify({ preset: 'cashier', overrides: { 'screen.reports': 0 } })]);
    } catch (_) { /* seeded already */ }
    currentDb = db;
    const mi = db.exec('SELECT id FROM menu_items LIMIT 1');
    menuItemId = mi?.[0]?.values?.[0]?.[0];
    const ii = db.exec('SELECT id FROM inventory_items LIMIT 1');
    invItemId = ii?.[0]?.values?.[0]?.[0];
  });

  afterAll(() => { currentDb?.close(); });

  // _setup defaults the actor to owner — reset explicitly per test.

  test('settings:setMany does not throw for owner (actorPerm import regression)', () => {
    setActor({ id: 1, name: 'Owner', role: 'owner' });
    const r = invoke('settings:setMany', { theme_color: 'emerald', upi_id: 'shop@upi' });
    expect(r.success).toBe(true);
    const row = currentDb.exec("SELECT value FROM settings WHERE key='upi_id'")[0];
    expect(row?.values?.[0]?.[0]).toBe('shop@upi');
  });

  test('settings:setMany skips sensitive keys for cashier but writes the rest', () => {
    setActor({ id: 5, name: 'Cashier', role: 'cashier' });
    const r = invoke('settings:setMany', { theme_color: 'rose', upi_id: 'hacker@upi' });
    // No throw, call succeeds overall; the sensitive key is skipped.
    expect(r.success).toBe(true);
    expect(r.skipped || []).toContain('upi_id');
    expect(r.skipped || []).not.toContain('theme_color');
    const upi = currentDb.exec("SELECT value FROM settings WHERE key='upi_id'")[0];
    expect(upi?.values?.[0]?.[0]).toBe('shop@upi'); // owner's value untouched
  });

  test('reports:liquorMargin denied for cashier (reports.financial=0), array for owner', () => {
    setActor({ id: 5, name: 'Cashier', role: 'cashier' });
    const denied = invoke('reports:liquorMargin', '2025-01-01', '2025-12-31');
    expect(denied.success).toBe(false);
    expect(denied.code).toBe('FORBIDDEN');

    setActor({ id: 1, name: 'Owner', role: 'owner' });
    const ok = invoke('reports:liquorMargin', '2025-01-01', '2025-12-31');
    expect(Array.isArray(ok)).toBe(true);
  });

  test('reports:vat and reports:tpSales return error envelope, never fake-empty on deny', () => {
    // Cashier preset legitimately holds screen.reports=1 — the override
    // is what strips it, and overrides live on the users row (user 99).
    setActor({ id: 99, name: 'Restricted Cashier', role: 'cashier' });
    const d = invoke('reports:vat', '2025-01-01', '2025-12-31', 'billed');
    expect(d.success).toBe(false);
    const t = invoke('reports:tpSales', '2025-01-01', '2025-12-31');
    expect(t.success).toBe(false);
  });

  test('menu:updateItem price change denied for cashier, allowed for owner', () => {
    if (!menuItemId) return; // fixture without menu rows — skip
    const priceRow = currentDb.exec(`SELECT price FROM menu_items WHERE id=${menuItemId}`)[0];
    const newPrice = (priceRow?.values?.[0]?.[0] || 100) + 5;

    setActor({ id: 5, name: 'Cashier', role: 'cashier' });
    const denied = invoke('menu:updateItem', menuItemId, { price: newPrice });
    expect(denied.success).toBe(false);
    expect(denied.code).toBe('FORBIDDEN');

    setActor({ id: 1, name: 'Owner', role: 'owner' });
    const ok = invoke('menu:updateItem', menuItemId, { price: newPrice });
    expect(ok.success).toBe(true);
  });

  test('inventory:update mrp change denied for cashier, allowed for owner', () => {
    if (!invItemId) return; // fixture without stock rows — skip
    setActor({ id: 5, name: 'Cashier', role: 'cashier' });
    const denied = invoke('inventory:update', invItemId, { mrp: 999 });
    expect(denied.success).toBe(false);
    expect(denied.code).toBe('FORBIDDEN');

    setActor({ id: 1, name: 'Owner', role: 'owner' });
    const ok = invoke('inventory:update', invItemId, { mrp: 999 });
    // Gate passed — a post-gate write error on the old fixture doesn't
    // change what this test covers; just never a FORBIDDEN.
    expect(!(ok.success === false && ok.code === 'FORBIDDEN')).toBe(true);
  });
});
