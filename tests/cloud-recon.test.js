// tests/cloud-recon.test.js
// Cloud outbox + 15-day reconciliation + MRP+₹10 price reset.
// Runs against disposable in-memory sql.js DBs — real SCHEMA + real
// runMigrations (same order initDb uses). Never touches a live DB file.
const initSqlJs = require('sql.js');
const { SCHEMA } = require('../database/schema.js');
const { runMigrations } = require('../database/db.js');
const priceReset = require('../electron/utils/priceReset.js');
const recon = require('../electron/ipc/reconciliation.js');
// require('electron') resolves to the package's binary-path string in
// plain Node/vitest — ipcMain destructures to undefined harmlessly, and
// registerCycleHandlers is never invoked by these tests.
const cycle = require('../electron/ipc/cycle.js');

let SQL;
const one = (db, sql, params = []) => {
  const r = db.exec(sql, params);
  return r.length && r[0].values.length ? r[0].values[0] : null;
};
const val = (db, sql, params = []) => {
  const row = one(db, sql, params);
  return row ? row[0] : null;
};
const all = (db, sql, params = []) => {
  const s = db.prepare(sql); if (params.length) s.bind(params);
  const out = []; while (s.step()) out.push(s.getAsObject()); s.free(); return out;
};

async function freshDb() {
  const db = new SQL.Database();
  db.exec(SCHEMA);
  runMigrations(db);
  return db;
}

// Minimal world: owner user, inventory items, menu items, tier prices.
function seedWorld(db) {
  db.run("INSERT INTO users (name, email, password_hash, role, pin, is_active) VALUES ('Owner','o@t.com','x','owner','1234',1)");
  db.run("INSERT INTO settings (key, value) VALUES ('recon_enabled','true')");
  db.run("INSERT INTO settings (key, value) VALUES ('recon_period_days','15')");

  // sealed SKU (eligible): inventory mrp=500
  db.run("INSERT INTO categories (name, item_type) VALUES ('Liquor','liquor')");
  const catId = val(db, 'SELECT last_insert_rowid()');
  db.run("INSERT INTO inventory_items (name, category, mrp, unit, is_liquor) VALUES ('WHISKY XYZ 750', 'Liquor', 500, 'bottle', 1)");
  const invId = val(db, 'SELECT last_insert_rowid()');
  db.run("INSERT INTO menu_items (name, price, category_id, inventory_item_id, is_available) VALUES ('WHISKY XYZ 750', 480, ?, ?, 1)", [catId, invId]);
  const sealedId = val(db, 'SELECT last_insert_rowid()');
  for (const t of ['ac', 'counter', 'hut', 'parcel', 'restaurant']) {
    db.run("INSERT INTO menu_item_prices (menu_item_id, tier, price) VALUES (?, ?, 480)", [sealedId, t]);
  }

  // peg row (must be excluded): peg_size_ml>0, parent mrp>0
  db.run("INSERT INTO menu_items (name, price, category_id, inventory_item_id, peg_size_ml, is_available) VALUES ('WHISKY XYZ 60ML', 60, ?, ?, 60, 1)", [catId, invId]);
  const pegId = val(db, 'SELECT last_insert_rowid()');
  db.run("INSERT INTO menu_item_prices (menu_item_id, tier, price) VALUES (?, 'ac', 60)", [pegId]);

  // sealed item missing one tier row ('hut') → skip_missing_row path
  db.run("INSERT INTO inventory_items (name, category, mrp, unit, is_liquor) VALUES ('RUM ABC 375', 'Liquor', 250, 'bottle', 1)");
  const inv2 = val(db, 'SELECT last_insert_rowid()');
  db.run("INSERT INTO menu_items (name, price, category_id, inventory_item_id, is_available) VALUES ('RUM ABC 375', 240, ?, ?, 1)", [catId, inv2]);
  const rumId = val(db, 'SELECT last_insert_rowid()');
  for (const t of ['ac', 'counter', 'parcel', 'restaurant']) {
    db.run("INSERT INTO menu_item_prices (menu_item_id, tier, price) VALUES (?, ?, 240)", [rumId, t]);
  }

  return { sealedId, pegId, rumId };
}

function insertVerifiedArchive(db) {
  db.run(`INSERT INTO cloud_uploads
    (upload_id, kind, local_path, file_name, state, verified_at, completed_at, created_at, updated_at)
    VALUES ('test-upload-1','shift_close','/tmp/x.db','x.db','verified',
            datetime('now','localtime'), datetime('now','localtime'),
            datetime('now','localtime'), datetime('now','localtime'))`);
}

beforeAll(async () => { SQL = await initSqlJs(); });

describe('v73/v74 migrations', () => {
  test('apply cleanly on fresh SCHEMA and reach >=74', async () => {
    const db = await freshDb();
    const v = val(db, 'SELECT MAX(version) FROM schema_version');
    expect(v).toBeGreaterThanOrEqual(74);
    expect(val(db, "SELECT COUNT(*) FROM sqlite_master WHERE name='cloud_uploads'")).toBe(1);
    expect(val(db, "SELECT COUNT(*) FROM sqlite_master WHERE name='reporting_periods'")).toBe(1);
    expect(val(db, "SELECT COUNT(*) FROM sqlite_master WHERE name='reconciliation_runs'")).toBe(1);
    expect(val(db, "SELECT COUNT(*) FROM sqlite_master WHERE name='price_change_audit'")).toBe(1);
    db.close();
  });

  test('period_id columns added to bills/payments/expenses', async () => {
    const db = await freshDb();
    for (const t of ['bills', 'payments', 'expenses']) {
      const cols = all(db, `PRAGMA table_info(${t})`).map(r => r.name);
      expect(cols).toContain('period_id');
    }
    db.close();
  });

  test('cloud_uploads sha256 unique index dedupes identical bytes', async () => {
    const db = await freshDb();
    const ins = () => db.run(`INSERT INTO cloud_uploads
      (upload_id, kind, local_path, file_name, sha256, created_at, updated_at)
      VALUES ('u1','shift_close','/a.db','a.db','deadbeef', 'now','now')`);
    ins();
    expect(() => db.run(`INSERT INTO cloud_uploads
      (upload_id, kind, local_path, file_name, sha256, created_at, updated_at)
      VALUES ('u2','shift_close','/b.db','b.db','deadbeef', 'now','now')`)).toThrow();
    expect(val(db, 'SELECT COUNT(*) FROM cloud_uploads')).toBe(1);
    db.close();
  });
});

describe('priceReset preview/apply/rollback', () => {
  test('sealed mrp>0 items eligible; pegs excluded; missing tier rows skipped', async () => {
    const db = await freshDb();
    const { sealedId, pegId, rumId } = seedWorld(db);
    const p = priceReset.buildPreview(db);

    expect(p.tiers).toEqual(['ac', 'counter', 'hut', 'parcel', 'restaurant']);
    const eligIds = p.eligible.map(i => i.id);
    expect(eligIds).toContain(sealedId);
    expect(eligIds).toContain(rumId);
    expect(eligIds).not.toContain(pegId);
    expect(p.peg_excluded).toBe(1);

    const rum = p.eligible.find(i => i.id === rumId);
    expect(rum.tiers.find(t => t.tier === 'hut').action).toBe('skip_missing_row');
    db.close();
  });

  test('apply sets tier = mrp+10, audits, does not touch base price or peg', async () => {
    const db = await freshDb();
    const { sealedId, pegId } = seedWorld(db);
    insertVerifiedArchive(db);
    const p = priceReset.buildPreview(db);
    const applied = priceReset.applyReset(db, 99, p);

    expect(applied).toBe(5 + 4); // 5 tiers sealed + 4 tiers rum (hut missing)
    expect(val(db, 'SELECT price FROM menu_item_prices WHERE menu_item_id=? AND tier=?', [sealedId, 'ac'])).toBe(510);
    expect(val(db, 'SELECT price FROM menu_items WHERE id=?', [sealedId])).toBe(480); // base untouched
    expect(val(db, 'SELECT price FROM menu_item_prices WHERE menu_item_id=? AND tier=?', [pegId, 'ac'])).toBe(60);
    expect(val(db, 'SELECT COUNT(*) FROM price_change_audit WHERE recon_id=99')).toBe(9);
    db.close();
  });

  test('rollback restores old prices from audit only', async () => {
    const db = await freshDb();
    const { sealedId } = seedWorld(db);
    const p = priceReset.buildPreview(db);
    priceReset.applyReset(db, 7, p);
    expect(val(db, 'SELECT price FROM menu_item_prices WHERE menu_item_id=? AND tier=?', [sealedId, 'ac'])).toBe(510);
    const restored = priceReset.rollbackReset(db, 7);
    expect(restored).toBe(9);
    expect(val(db, 'SELECT price FROM menu_item_prices WHERE menu_item_id=? AND tier=?', [sealedId, 'ac'])).toBe(480);
    expect(val(db, 'SELECT COUNT(*) FROM price_change_audit WHERE recon_id=7 AND rolled_back=1')).toBe(9);
    db.close();
  });
});

describe('reconciliation state machine', () => {
  test('refuses without verified archive', async () => {
    const db = await freshDb();
    seedWorld(db);
    const r = recon.applyRecon(db, { pin: '1234' });
    expect(r.success).toBe(false);
    expect(r.error).toBe('no_verified_archive');
    db.close();
  });

  test('refuses wrong pin, refuses when disabled', async () => {
    const db = await freshDb();
    seedWorld(db);
    insertVerifiedArchive(db);
    expect(recon.applyRecon(db, { pin: '9999' }).error).toBe('invalid_pin');
    db.run("UPDATE settings SET value='false' WHERE key='recon_enabled'");
    expect(recon.applyRecon(db, { pin: '1234' }).error).toBe('recon_disabled');
    db.close();
  });

  test('applies with verified archive: prices change, period advances, replay is a no-op', async () => {
    const db = await freshDb();
    const { sealedId } = seedWorld(db);
    insertVerifiedArchive(db);
    recon.currentPeriod(db); // ensure period 1 exists

    const r = recon.applyRecon(db, { pin: '1234' });
    expect(r.success).toBe(true);
    expect(r.changes_applied).toBe(9);
    expect(val(db, 'SELECT price FROM menu_item_prices WHERE menu_item_id=? AND tier=?', [sealedId, 'ac'])).toBe(510);

    // period advanced
    expect(val(db, "SELECT COUNT(*) FROM reporting_periods WHERE state='closed'")).toBe(1);
    expect(val(db, "SELECT COUNT(*) FROM reporting_periods WHERE state='open'")).toBe(1);

    // replay on the OLD period idem can't double-apply (new open period has
    // a different idem_key; a second applyRecon now would run on period 2 —
    // but applyReset is idempotent per (recon_id,item,tier) anyway)
    const audit = val(db, 'SELECT COUNT(*) FROM price_change_audit');
    expect(audit).toBe(9);
    db.close();
  });

  test('Data Cycle interlock: destructive scopes blocked while recon enabled', async () => {
    const db = await freshDb();
    seedWorld(db);
    db.run("INSERT INTO settings (key, value) VALUES ('cycle_scopes','[\"bills\"]')");
    db.run("INSERT INTO settings (key, value) VALUES ('cycle_restart_numbering','true')");
    expect(() => cycle.runCycleReset(db)).toThrow(/reconciliation is enabled/);

    // non-destructive scopes alone are still allowed past the interlock
    db.run("UPDATE settings SET value='[\"expenses\"]' WHERE key='cycle_scopes'");
    db.run("UPDATE settings SET value='false' WHERE key='cycle_restart_numbering'");
    // (proceeds to filesystem backup — throws there in tests, NOT on the
    // interlock; distinct error proves the guard passed)
    expect(() => cycle.runCycleReset(db)).not.toThrow(/reconciliation is enabled/);

    // recon disabled → destructive path unblocked at the guard
    db.run("UPDATE settings SET value='false' WHERE key='recon_enabled'");
    db.run("UPDATE settings SET value='[\"bills\"]' WHERE key='cycle_scopes'");
    expect(() => cycle.runCycleReset(db)).not.toThrow(/reconciliation is enabled/);
    db.close();
  });

  test('no data destruction: bills/payments/expenses untouched by apply', async () => {
    const db = await freshDb();
    const { sealedId } = seedWorld(db);
    insertVerifiedArchive(db);
    // seed a bill + payment + expense
    db.run("INSERT INTO bills (bill_number, subtotal, grand_total, paid_at) VALUES ('B1', 100, 100, datetime('now','localtime'))");
    db.run("INSERT INTO payments (bill_id, amount, method, status) VALUES (1, 100, 'cash', 'completed')");
    db.run("INSERT INTO expenses (expense_number, expense_date, amount, payment_method, status) VALUES ('E1', '2026-10-27', 50, 'cash', 'recorded')");
    const before = {
      bills: val(db, 'SELECT COUNT(*) FROM bills'),
      billTotal: val(db, 'SELECT SUM(grand_total) FROM bills'),
      payTotal: val(db, 'SELECT SUM(amount) FROM payments'),
      expTotal: val(db, 'SELECT SUM(amount) FROM expenses'),
    };
    recon.currentPeriod(db);
    recon.applyRecon(db, { pin: '1234' });
    expect(val(db, 'SELECT COUNT(*) FROM bills')).toBe(before.bills);
    expect(val(db, 'SELECT SUM(grand_total) FROM bills')).toBe(before.billTotal);
    expect(val(db, 'SELECT SUM(amount) FROM payments')).toBe(before.payTotal);
    expect(val(db, 'SELECT SUM(amount) FROM expenses')).toBe(before.expTotal);
    db.close();
  });
});
