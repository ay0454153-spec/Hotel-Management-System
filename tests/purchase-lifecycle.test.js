// tests/purchase-lifecycle.test.js
// Purchase lifecycle controls — draft delete + confirmed cancel/reversal.
// Verifies the existing backend semantics that the UI now exposes:
//   deletePurchase        → draft only, zero stock touch
//   cancelConfirmedPurchase → confirmed only, atomic full reversal
//   paid purchases        → neither deletable nor cancellable

const fs = require('fs');
const path = require('path');
const { getSql, one, all } = require('./db-helpers');
const { MIGRATIONS } = require('../database/phase1_foundation_migrations');
const { MIGRATIONS: PHASE5_MIGRATIONS } = require('../database/phase5_purchase_migrations');
const { PurchaseService } = require('../services/commercial/PurchaseService');

let SQL;
let migratedData;

function hasCol(db, table, col) {
  const r = db.exec(`PRAGMA table_info(${table})`);
  return !!(r[0] && r[0].values.some(v => v[1] === col));
}
function addCol(db, table, col, def) {
  if (!hasCol(db, table, col)) db.run(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}

describe('Purchase Lifecycle (delete draft / cancel confirmed)', () => {
  beforeAll(async () => {
    SQL = await getSql();
    const fixture = path.resolve(__dirname, 'fixtures', 'v1-production-style', 'fixture.db');
    const db = new SQL.Database(fs.readFileSync(fixture));
    MIGRATIONS[0].up(db);
    for (const m of PHASE5_MIGRATIONS) m.up(db);
    // Match production shape (db.js inline v21 chain) — same as tp tests.
    addCol(db, 'inventory_items', 'scm_item_code', 'TEXT DEFAULT NULL');
    addCol(db, 'inventory_items', 'case_size', 'INTEGER DEFAULT NULL');
    addCol(db, 'inventory_items', 'mrp', 'REAL DEFAULT NULL');
    addCol(db, 'inventory_items', 'abv_percent', 'REAL DEFAULT NULL');
    // Pack bridge — PurchaseService confirm reads purchase_unit/conversion_qty.
    addCol(db, 'inventory_items', 'purchase_unit', 'TEXT DEFAULT NULL');
    addCol(db, 'inventory_items', 'consumption_unit', 'TEXT DEFAULT NULL');
    addCol(db, 'inventory_items', 'conversion_qty', 'REAL DEFAULT NULL');
    addCol(db, 'suppliers', 'scm_party_code', 'TEXT DEFAULT NULL');
    addCol(db, 'suppliers', 'district', 'TEXT DEFAULT NULL');
    for (const [col, def] of [
      ['manual_tp_no', 'TEXT DEFAULT NULL'], ['received_date', 'TEXT DEFAULT NULL'],
      ['inward_no', 'TEXT DEFAULT NULL'], ['inward_date', 'TEXT DEFAULT NULL'],
      ['paid_amount', 'REAL DEFAULT 0'], ['discount_amount', 'REAL DEFAULT 0'],
      ['tcs_percent', 'REAL DEFAULT 0'], ['extra_charges', 'REAL DEFAULT 0'],
      ['transporter_name', 'TEXT DEFAULT NULL'], ['transporter_address', 'TEXT DEFAULT NULL'],
      ['transporter_route', 'TEXT DEFAULT NULL'], ['vehicle_no', 'TEXT DEFAULT NULL'],
      ['driver_name', 'TEXT DEFAULT NULL'], ['driver_mobile', 'TEXT DEFAULT NULL'],
      ['driver_license', 'TEXT DEFAULT NULL'], ['transporter_city', 'TEXT DEFAULT NULL'],
    ]) addCol(db, 'purchases', col, def);
    for (const [col, def] of [
      ['tp_no', 'TEXT DEFAULT NULL'], ['qty_cases', 'REAL DEFAULT NULL'],
      ['batch_no', 'TEXT DEFAULT NULL'], ['mfg_month', 'TEXT DEFAULT NULL'], ['mrp', 'REAL DEFAULT NULL'],
    ]) addCol(db, 'purchase_items', col, def);
    migratedData = db.export();
    db.close();
  });

  function freshDb() { return new SQL.Database(migratedData); }
  function lastId(db) { return db.exec('SELECT last_insert_rowid() as id')[0].values[0][0]; }

  function addItem(db, { name, store = 0, counter = 0 }) {
    db.run(
      `INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor, bottle_size_ml)
       VALUES (?, 'Liquor', ?, ?, ?, 'bottles', 1, 750)`,
      [name, store + counter, store, counter]
    );
    return lastId(db);
  }
  function addSupplier(db, name) {
    db.run('INSERT INTO suppliers (name) VALUES (?)', [name]);
    return lastId(db);
  }
  // Draft purchase with one inventory-linked line.
  function addDraft(db, { supplierId, itemId, qty = 12, rate = 500 }) {
    db.run(
      `INSERT INTO purchases (supplier_id, invoice_number, tp_number, tp_date, invoice_date, subtotal, tax_amount, total_amount, status, notes)
       VALUES (?, 'INV-1', 'TP1', '2026-07-04', '2026-07-04', ?, 0, ?, 'draft', 'test')`,
      [supplierId, qty * rate, qty * rate]
    );
    const pid = lastId(db);
    db.run(
      `INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount)
       VALUES (?, ?, 'Brand X', ?, 'bottles', ?, 0, ?)`,
      [pid, itemId, qty, rate, qty * rate]
    );
    return pid;
  }
  const movementsFor = (db, pid) =>
    all(db, "SELECT * FROM stock_movements WHERE reference_type='purchase' AND reference_id = ?", [pid]);

  // ---------- A. DELETE DRAFT ----------

  it('A. delete draft → purchase + items removed, stock + movements untouched', () => {
    const db = freshDb();
    const itemId = addItem(db, { name: 'Brand X', store: 5, counter: 2 });
    const supId = addSupplier(db, 'ABC Wines');
    const pid = addDraft(db, { supplierId: supId, itemId });
    const mvBefore = one(db, 'SELECT COUNT(*) c FROM stock_movements').c;

    const svc = new PurchaseService(db);
    svc.deletePurchase(pid);

    expect(one(db, 'SELECT COUNT(*) c FROM purchases WHERE id = ?', [pid]).c).toBe(0);
    expect(one(db, 'SELECT COUNT(*) c FROM purchase_items WHERE purchase_id = ?', [pid]).c).toBe(0);
    const item = one(db, 'SELECT store_stock, counter_stock, current_stock FROM inventory_items WHERE id = ?', [itemId]);
    expect(item.store_stock).toBe(5);
    expect(item.counter_stock).toBe(2);
    expect(item.current_stock).toBe(7);
    expect(one(db, 'SELECT COUNT(*) c FROM stock_movements').c).toBe(mvBefore);
    // Supplier + inventory master untouched
    expect(one(db, 'SELECT COUNT(*) c FROM suppliers WHERE id = ?', [supId]).c).toBe(1);
    db.close();
  });

  // ---------- B/C. DELETE non-draft rejected ----------

  it('B. delete confirmed → rejected, purchase preserved', () => {
    const db = freshDb();
    const itemId = addItem(db, { name: 'Brand X', store: 5 });
    const pid = addDraft(db, { supplierId: addSupplier(db, 'ABC'), itemId });
    const svc = new PurchaseService(db);
    svc.confirmPurchase(pid);
    expect(() => svc.deletePurchase(pid)).toThrow(/cannot be deleted/i);
    expect(one(db, 'SELECT status s FROM purchases WHERE id = ?', [pid]).s).toBe('confirmed');
    expect(one(db, 'SELECT store_stock s FROM inventory_items WHERE id = ?', [itemId]).s).toBe(17);
    db.close();
  });

  it('B2. delete paid → rejected', () => {
    const db = freshDb();
    const itemId = addItem(db, { name: 'Brand X', store: 5 });
    const pid = addDraft(db, { supplierId: addSupplier(db, 'ABC'), itemId });
    const svc = new PurchaseService(db);
    svc.confirmPurchase(pid);
    db.run("UPDATE purchases SET status='paid' WHERE id = ?", [pid]);
    expect(() => svc.deletePurchase(pid)).toThrow(/cannot be deleted/i);
    expect(one(db, 'SELECT status s FROM purchases WHERE id = ?', [pid]).s).toBe('paid');
    db.close();
  });

  it('C. delete cancelled → rejected', () => {
    const db = freshDb();
    const itemId = addItem(db, { name: 'Brand X', store: 5 });
    const pid = addDraft(db, { supplierId: addSupplier(db, 'ABC'), itemId });
    const svc = new PurchaseService(db);
    svc.confirmPurchase(pid);
    svc.cancelConfirmedPurchase(pid);
    expect(() => svc.deletePurchase(pid)).toThrow(/cannot be deleted/i);
    expect(one(db, 'SELECT status s FROM purchases WHERE id = ?', [pid]).s).toBe('cancelled');
    db.close();
  });

  // ---------- D. CANCEL CONFIRMED — full reversal semantics ----------

  it('D. cancel confirmed → stock restored, original IN kept, reversal metadata correct', () => {
    const db = freshDb();
    const itemId = addItem(db, { name: 'Brand X', store: 5 });
    const pid = addDraft(db, { supplierId: addSupplier(db, 'ABC'), itemId, qty: 12 });
    const svc = new PurchaseService(db);
    svc.confirmPurchase(pid);
    expect(one(db, 'SELECT store_stock s FROM inventory_items WHERE id = ?', [itemId]).s).toBe(17);

    svc.cancelConfirmedPurchase(pid);

    expect(one(db, 'SELECT status s FROM purchases WHERE id = ?', [pid]).s).toBe('cancelled');
    expect(one(db, 'SELECT store_stock s FROM inventory_items WHERE id = ?', [itemId]).s).toBe(5);

    const mv = movementsFor(db, pid);
    const original = mv.filter(m => m.is_reversal === 0);
    const reversals = mv.filter(m => m.is_reversal === 1);
    expect(original.length).toBe(1);                    // original IN immutable
    expect(original[0].movement_type).toBe('in');
    expect(original[0].quantity).toBe(12);
    expect(reversals.length).toBe(1);
    expect(reversals[0].related_movement_id).toBe(original[0].id);
    expect(reversals[0].reversal_group_id).toBeTruthy();
    expect(reversals[0].movement_type).toBe('out');     // reversal of store IN = consume from store
    expect(reversals[0].quantity).toBe(12);
    db.close();
  });

  // ---------- E/F/G. invalid cancels ----------

  it('E. cancel draft → rejected', () => {
    const db = freshDb();
    const itemId = addItem(db, { name: 'Brand X' });
    const pid = addDraft(db, { supplierId: addSupplier(db, 'ABC'), itemId });
    const svc = new PurchaseService(db);
    expect(() => svc.cancelConfirmedPurchase(pid)).toThrow();
    expect(one(db, 'SELECT status s FROM purchases WHERE id = ?', [pid]).s).toBe('draft');
    expect(movementsFor(db, pid).length).toBe(0);
    db.close();
  });

  it('F. cancel already-cancelled → rejected', () => {
    const db = freshDb();
    const itemId = addItem(db, { name: 'Brand X', store: 5 });
    const pid = addDraft(db, { supplierId: addSupplier(db, 'ABC'), itemId });
    const svc = new PurchaseService(db);
    svc.confirmPurchase(pid);
    svc.cancelConfirmedPurchase(pid);
    expect(() => svc.cancelConfirmedPurchase(pid)).toThrow(/already/i);
    db.close();
  });

  it('F2. cancel paid → rejected', () => {
    const db = freshDb();
    const itemId = addItem(db, { name: 'Brand X', store: 5 });
    const pid = addDraft(db, { supplierId: addSupplier(db, 'ABC'), itemId });
    const svc = new PurchaseService(db);
    svc.confirmPurchase(pid);
    db.run("UPDATE purchases SET status='paid' WHERE id = ?", [pid]);
    expect(() => svc.cancelConfirmedPurchase(pid)).toThrow();
    expect(one(db, 'SELECT status s FROM purchases WHERE id = ?', [pid]).s).toBe('paid');
    db.close();
  });

  it('G. double cancel → second rejected, no second reversal, no extra stock deduction', () => {
    const db = freshDb();
    const itemId = addItem(db, { name: 'Brand X', store: 5 });
    const pid = addDraft(db, { supplierId: addSupplier(db, 'ABC'), itemId, qty: 12 });
    const svc = new PurchaseService(db);
    svc.confirmPurchase(pid);
    svc.cancelConfirmedPurchase(pid);
    const stockAfterFirst = one(db, 'SELECT store_stock s FROM inventory_items WHERE id = ?', [itemId]).s;
    const reversalCount = movementsFor(db, pid).filter(m => m.is_reversal === 1).length;

    expect(() => svc.cancelConfirmedPurchase(pid)).toThrow();
    expect(one(db, 'SELECT store_stock s FROM inventory_items WHERE id = ?', [itemId]).s).toBe(stockAfterFirst);
    expect(movementsFor(db, pid).filter(m => m.is_reversal === 1).length).toBe(reversalCount);
    db.close();
  });

  // ---------- H. insufficient store stock → cancel rejected atomically ----------

  it('H. insufficient store stock → cancel rejected, no partial reversal, still confirmed', () => {
    const db = freshDb();
    const itemId = addItem(db, { name: 'Brand X', store: 5 });
    const pid = addDraft(db, { supplierId: addSupplier(db, 'ABC'), itemId, qty: 12 });
    const svc = new PurchaseService(db);
    svc.confirmPurchase(pid); // store = 17
    // Stock consumed elsewhere — only 3 left, reversal needs 12.
    db.run('UPDATE inventory_items SET store_stock = 3 WHERE id = ?', [itemId]);

    expect(() => svc.cancelConfirmedPurchase(pid)).toThrow(/insufficient/i);
    expect(one(db, 'SELECT status s FROM purchases WHERE id = ?', [pid]).s).toBe('confirmed');
    expect(one(db, 'SELECT store_stock s FROM inventory_items WHERE id = ?', [itemId]).s).toBe(3);
    expect(movementsFor(db, pid).filter(m => m.is_reversal === 1).length).toBe(0);
    db.close();
  });

  // ---------- I. transaction failure → no partial mutation ----------

  it('I. mid-cancel failure → rollback leaves purchase confirmed, zero reversals', () => {
    const db = freshDb();
    const itemId = addItem(db, { name: 'Brand X', store: 5 });
    const pid = addDraft(db, { supplierId: addSupplier(db, 'ABC'), itemId, qty: 12 });
    const svc = new PurchaseService(db);
    svc.confirmPurchase(pid);
    // Force failure inside pre-validation: item row gone → entityNotFound.
    db.run('DELETE FROM inventory_items WHERE id = ?', [itemId]);

    expect(() => svc.cancelConfirmedPurchase(pid)).toThrow();
    expect(one(db, 'SELECT status s FROM purchases WHERE id = ?', [pid]).s).toBe('confirmed');
    expect(movementsFor(db, pid).filter(m => m.is_reversal === 1).length).toBe(0);
    db.close();
  });

  // ---------- J/K. counter_stock + current_stock boundaries ----------

  it('J+K. cancel does not touch counter_stock or current_stock', () => {
    const db = freshDb();
    const itemId = addItem(db, { name: 'Brand X', store: 5, counter: 4 });
    const pid = addDraft(db, { supplierId: addSupplier(db, 'ABC'), itemId, qty: 12 });
    const svc = new PurchaseService(db);
    svc.confirmPurchase(pid);
    svc.cancelConfirmedPurchase(pid);
    const item = one(db, 'SELECT store_stock, counter_stock, current_stock FROM inventory_items WHERE id = ?', [itemId]);
    expect(item.store_stock).toBe(5);       // back to pre-purchase
    expect(item.counter_stock).toBe(4);     // untouched
    expect(item.current_stock).toBe(9);     // legacy column — never written
    db.close();
  });
});
