// tests/tp-reconciliation.test.js
// TP import reconciliation — Phase A/B spec matrix (A–X).
// Pure-function coverage for tpPreview.js + commit-path coverage for
// tpCommit.js against a real (fixture-derived) sqlite db.

const fs = require('fs');
const path = require('path');
const { getSql, one, all } = require('./db-helpers');
const { MIGRATIONS } = require('../database/phase1_foundation_migrations');
const { MIGRATIONS: PHASE5_MIGRATIONS } = require('../database/phase5_purchase_migrations');

const {
  enrichTpPreview, classifyLine, matchItem, matchSupplier,
  findDuplicatePurchase, norm,
} = require('../electron/utils/tpPreview');
const { commitTpPurchases } = require('../electron/utils/tpCommit');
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

describe('TP Reconciliation (Phase A/B)', () => {
  beforeAll(async () => {
    SQL = await getSql();
    const fixture = path.resolve(__dirname, 'fixtures', 'v1-production-style', 'fixture.db');
    const db = new SQL.Database(fs.readFileSync(fixture));
    MIGRATIONS[0].up(db);
    for (const m of PHASE5_MIGRATIONS) m.up(db);
    // SCM/size columns live in the db.js inline migration chain, not phase
    // files — add them here so the test db matches production shape.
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
    // purchases TP header + transporter block (db.js v21 inline migration)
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
    // purchase_items TP line detail
    for (const [col, def] of [
      ['tp_no', 'TEXT DEFAULT NULL'], ['qty_cases', 'REAL DEFAULT NULL'],
      ['case_size', 'REAL DEFAULT NULL'], // tpCommit INSERTs it since 8a963a6
      ['batch_no', 'TEXT DEFAULT NULL'], ['mfg_month', 'TEXT DEFAULT NULL'], ['mrp', 'REAL DEFAULT NULL'],
    ]) addCol(db, 'purchase_items', col, def);
    migratedData = db.export();
    db.close();
  });

  function freshDb() { return new SQL.Database(migratedData); }
  function lastId(db) { return db.exec('SELECT last_insert_rowid() as id')[0].values[0][0]; }

  function addItem(db, { name, scm = null, size = 750, store = 0, counter = 0, mrp = null }) {
    db.run(
      `INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor, bottle_size_ml, scm_item_code, mrp)
       VALUES (?, 'Liquor', ?, ?, ?, 'bottles', 1, ?, ?, ?)`,
      [name, store + counter, store, counter, size, scm, mrp]
    );
    return lastId(db);
  }
  function addSupplier(db, { name, scm = null, district = null }) {
    db.run('INSERT INTO suppliers (name, scm_party_code, district) VALUES (?, ?, ?)', [name, scm, district]);
    return lastId(db);
  }
  function itemRows(db) {
    return all(db, 'SELECT id, name, scm_item_code, bottle_size_ml, case_size, mrp, category, is_liquor, store_stock, counter_stock FROM inventory_items');
  }
  function supplierRows(db) {
    return all(db, 'SELECT id, name, scm_party_code, district FROM suppliers');
  }
  function purchaseRows(db) {
    return all(db,
      `SELECT p.id, p.status, p.tp_number, p.tp_date, p.supplier_id, p.total_amount, p.notes,
              s.name AS supplier_name, s.scm_party_code AS supplier_scm
       FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id`);
  }

  const line = (over = {}) => ({
    scm_item_code: null, item_name: 'Brand X', size: '750 ML (12)',
    bottle_size_ml: 750, case_size: 12, quantity: 12, mrp: 500,
    batch_no: 'B1', mfg_month: '01/2026', bulk_liters: 9, abv_percent: 42.8,
    tp_no: 'TP1', ...over,
  });
  const tp = (over = {}) => ({
    auto_tp_no: 'TP1001', tp_date: '2026-07-04', party_name: 'ABC Wines',
    scm_party_code: 'SCM1', district: 'Pune', lines: [line()], ...over,
  });

  // ---------- A–F: line classification ----------

  it('A. exact scm code + exact size → matched', () => {
    const db = freshDb();
    const id = addItem(db, { name: 'Brand X', scm: 'SC100', size: 750 });
    const items = itemRows(db);
    const m = matchItem(items, { scm_item_code: 'SC100', item_name: 'Brand X' });
    const cls = classifyLine(line({ scm_item_code: 'SC100' }), m, []);
    expect(m.id).toBe(id);
    expect(cls.status).toBe('matched');
    db.close();
  });

  it('A2. exact name + exact size → matched', () => {
    const db = freshDb();
    addItem(db, { name: 'Brand X', size: 750 });
    const items = itemRows(db);
    const m = matchItem(items, { scm_item_code: null, item_name: 'Brand X' });
    const cls = classifyLine(line(), m, [{ id: m.id, name: 'Brand X', bottle_size_ml: 750 }]);
    expect(cls.status).toBe('matched');
    db.close();
  });

  it('B. same item + different size → size_mismatch', () => {
    const db = freshDb();
    addItem(db, { name: 'Brand X', scm: 'SC100', size: 750 });
    const items = itemRows(db);
    const m = matchItem(items, { scm_item_code: 'SC100', item_name: 'Brand X' });
    const cls = classifyLine(line({ scm_item_code: 'SC100', bottle_size_ml: 375 }), m, []);
    expect(cls.status).toBe('size_mismatch');
    expect(cls.reason).toMatch(/size differs/);
    db.close();
  });

  it('C. same name + multiple sizes → ambiguous', () => {
    const db = freshDb();
    addItem(db, { name: 'Brand X', size: 750 });
    addItem(db, { name: 'Brand X', size: 375 });
    const items = itemRows(db);
    const m = matchItem(items, { scm_item_code: null, item_name: 'Brand X' });
    const candidates = items.filter(i => norm(i.name) === norm('Brand X'));
    const cls = classifyLine(line(), m, candidates);
    expect(cls.status).toBe('ambiguous');
    expect(candidates.length).toBe(2);
    db.close();
  });

  it('D. missing item name → missing_data', () => {
    const cls = classifyLine(line({ item_name: '' }), null, []);
    expect(cls.status).toBe('missing_data');
  });

  it('E. missing/zero quantity → missing_data', () => {
    expect(classifyLine(line({ quantity: 0 }), null, []).status).toBe('missing_data');
    expect(classifyLine(line({ quantity: null }), null, []).status).toBe('missing_data');
    expect(classifyLine(line({ quantity: -3 }), null, []).status).toBe('missing_data');
  });

  it('F. genuinely new item → new', () => {
    const db = freshDb();
    const items = itemRows(db);
    const m = matchItem(items, { scm_item_code: 'NOPE', item_name: 'Never Seen' });
    const cls = classifyLine(line({ item_name: 'Never Seen', scm_item_code: 'NOPE' }), m, []);
    expect(m).toBeNull();
    expect(cls.status).toBe('new');
    db.close();
  });

  // ---------- G–I: supplier matching ----------

  it('G. existing supplier by scm_party_code → matched', () => {
    const db = freshDb();
    const id = addSupplier(db, { name: 'ABC Wines', scm: 'SCM1' });
    const m = matchSupplier(supplierRows(db), { scm_party_code: 'SCM1', party_name: 'ABC Wines' });
    expect(m.id).toBe(id);
    expect(m.by).toBe('scm_party_code');
    db.close();
  });

  it('H. supplier name normalization → same supplier', () => {
    const db = freshDb();
    const id = addSupplier(db, { name: 'ABC  Wines   Pvt' });
    const m = matchSupplier(supplierRows(db), { scm_party_code: null, party_name: '  abc wines pvt ' });
    expect(m.id).toBe(id);
    expect(m.by).toBe('name');
    db.close();
  });

  it('I. unknown supplier → no match (NEW SUPPLIER in UI)', () => {
    const db = freshDb();
    const m = matchSupplier(supplierRows(db), { scm_party_code: 'ZZZ', party_name: 'New Dealer' });
    expect(m).toBeNull();
    db.close();
  });

  // ---------- J–L: duplicates + preview read-only ----------

  it('J. duplicate TP detected at preview', () => {
    const db = freshDb();
    const supId = addSupplier(db, { name: 'ABC Wines', scm: 'SCM1' });
    db.run("INSERT INTO purchases (supplier_id, tp_number, tp_date, total_amount, status, notes) VALUES (?, 'TP1001', '2026-07-04', 6000, 'confirmed', 'TP import TP1001')", [supId]);
    const enriched = enrichTpPreview({
      purchases: [tp()], suppliers: supplierRows(db), items: itemRows(db), existingPurchases: purchaseRows(db),
    });
    expect(enriched.purchases[0].duplicate).toBeTruthy();
    expect(enriched.duplicate_purchases).toBe(1);
    db.close();
  });

  it('J2. duplicate survives supplier respelling (normalized name)', () => {
    const db = freshDb();
    addSupplier(db, { name: 'ABC Wines' });
    db.run("INSERT INTO purchases (supplier_id, tp_number, tp_date, total_amount, status, notes) VALUES (?, 'TP1001', '2026-07-04', 6000, 'draft', 'TP import TP1001')", [lastId(db)]);
    // File spells the supplier differently — no supplier match, but the
    // normalized-name leg of the dedupe still catches it.
    const enriched = enrichTpPreview({
      purchases: [tp({ party_name: 'abc  wines' })],
      suppliers: supplierRows(db), items: itemRows(db), existingPurchases: purchaseRows(db),
    });
    expect(enriched.purchases[0].duplicate).toBeTruthy();
    db.close();
  });

  it('K. duplicate TP blocked at commit', () => {
    const db = freshDb();
    const supId = addSupplier(db, { name: 'ABC Wines', scm: 'SCM1' });
    db.run("INSERT INTO purchases (supplier_id, tp_number, tp_date, total_amount, status, notes) VALUES (?, 'TP1001', '2026-07-04', 6000, 'confirmed', 'TP import TP1001')", [supId]);
    const before = one(db, 'SELECT COUNT(*) c FROM purchases').c;
    const res = commitTpPurchases(db, { purchases: [tp({ supplier_id: supId })] });
    expect(res.created.length).toBe(0);
    expect(res.duplicates.length).toBe(1);
    expect(one(db, 'SELECT COUNT(*) c FROM purchases').c).toBe(before);
    db.close();
  });

  it('L. preview causes zero DB mutation', () => {
    const db = freshDb();
    addItem(db, { name: 'Brand X', scm: 'SC100' });
    addSupplier(db, { name: 'ABC Wines', scm: 'SCM1' });
    const counts = (d) => ({
      items: one(d, 'SELECT COUNT(*) c FROM inventory_items').c,
      suppliers: one(d, 'SELECT COUNT(*) c FROM suppliers').c,
      purchases: one(d, 'SELECT COUNT(*) c FROM purchases').c,
      movements: one(d, 'SELECT COUNT(*) c FROM stock_movements').c,
    });
    const before = counts(db);
    enrichTpPreview({ purchases: [tp()], suppliers: supplierRows(db), items: itemRows(db), existingPurchases: purchaseRows(db) });
    expect(counts(db)).toEqual(before);
    db.close();
  });

  // ---------- M–R: commit + confirm + reversal ----------

  it('M. commit creates draft purchase + lines, no stock', () => {
    const db = freshDb();
    const itemId = addItem(db, { name: 'Brand X', scm: 'SC100', store: 5 });
    addSupplier(db, { name: 'ABC Wines', scm: 'SCM1' });
    const res = commitTpPurchases(db, {
      purchases: [tp({
        supplier_match: { id: supplierRows(db)[0].id, name: 'ABC Wines', by: 'scm_party_code' },
        lines: [line({ scm_item_code: 'SC100', inventory_item_id: itemId })],
      })],
    });
    expect(res.created.length).toBe(1);
    const p = one(db, 'SELECT * FROM purchases WHERE id = ?', [res.created[0].purchase_id]);
    expect(p.status).toBe('draft');
    expect(p.notes).toBe('TP import TP1001');
    expect(p.tp_number).toBe('TP1001');
    const items = all(db, 'SELECT * FROM purchase_items WHERE purchase_id = ?', [p.id]);
    expect(items.length).toBe(1);
    expect(items[0].inventory_item_id).toBe(itemId);
    // No stock movement for this purchase, store_stock unchanged
    expect(one(db, 'SELECT store_stock s FROM inventory_items WHERE id = ?', [itemId]).s).toBe(5);
    expect(one(db, "SELECT COUNT(*) c FROM stock_movements WHERE reference_type='purchase' AND reference_id = ?", [p.id]).c).toBe(0);
    db.close();
  });

  it('M2. commit creates new supplier + new item when requested', () => {
    const db = freshDb();
    const res = commitTpPurchases(db, {
      purchases: [tp({
        create_supplier: true,
        lines: [line({ item_name: 'New Brand', scm_item_code: 'SC999', create_new: true })],
      })],
    });
    expect(res.created.length).toBe(1);
    const sup = one(db, "SELECT * FROM suppliers WHERE scm_party_code = 'SCM1'");
    expect(sup).toBeTruthy();
    expect(sup.name).toBe('ABC Wines');
    const item = one(db, "SELECT * FROM inventory_items WHERE scm_item_code = 'SC999'");
    expect(item).toBeTruthy();
    expect(item.is_liquor).toBe(1);
    expect(item.bottle_size_ml).toBe(750);
    expect(item.case_size).toBe(12);
    expect(item.mrp).toBe(500);
    const p = one(db, 'SELECT * FROM purchases WHERE id = ?', [res.created[0].purchase_id]);
    expect(p.supplier_id).toBe(sup.id);
    db.close();
  });

  it('N+O+P. confirm adds store_stock + IN movement, counter untouched', () => {
    const db = freshDb();
    const itemId = addItem(db, { name: 'Brand X', scm: 'SC100', store: 5, counter: 3 });
    const res = commitTpPurchases(db, {
      purchases: [tp({ lines: [line({ scm_item_code: 'SC100', inventory_item_id: itemId, quantity: 12 })] })],
    });
    const svc = new PurchaseService(db);
    svc.confirmPurchase(res.created[0].purchase_id);
    const item = one(db, 'SELECT store_stock, counter_stock FROM inventory_items WHERE id = ?', [itemId]);
    expect(item.store_stock).toBe(17);       // 5 + 12
    expect(item.counter_stock).toBe(3);      // unchanged
    const mv = all(db, "SELECT * FROM stock_movements WHERE reference_type='purchase' AND reference_id = ?", [res.created[0].purchase_id]);
    expect(mv.length).toBe(1);
    expect(mv[0].movement_type).toBe('in');
    expect(mv[0].quantity).toBe(12);
    expect(one(db, 'SELECT status s FROM purchases WHERE id = ?', [res.created[0].purchase_id]).s).toBe('confirmed');
    db.close();
  });

  it('Q. cancel confirmed purchase reverses stock', () => {
    const db = freshDb();
    const itemId = addItem(db, { name: 'Brand X', scm: 'SC100', store: 5 });
    const res = commitTpPurchases(db, {
      purchases: [tp({ lines: [line({ scm_item_code: 'SC100', inventory_item_id: itemId, quantity: 12 })] })],
    });
    const svc = new PurchaseService(db);
    svc.confirmPurchase(res.created[0].purchase_id);
    svc.cancelConfirmedPurchase(res.created[0].purchase_id);
    const item = one(db, 'SELECT store_stock FROM inventory_items WHERE id = ?', [itemId]);
    expect(item.store_stock).toBe(5); // restored
    const reversals = all(db, "SELECT * FROM stock_movements WHERE reference_type='purchase' AND reference_id = ? AND is_reversal = 1", [res.created[0].purchase_id]);
    expect(reversals.length).toBe(1);
    expect(one(db, 'SELECT status s FROM purchases WHERE id = ?', [res.created[0].purchase_id]).s).toBe('cancelled');
    db.close();
  });

  it('R. second identical TP import → duplicate, no extra stock', () => {
    const db = freshDb();
    const itemId = addItem(db, { name: 'Brand X', scm: 'SC100', store: 0 });
    addSupplier(db, { name: 'ABC Wines', scm: 'SCM1' });
    const payload = () => ({
      purchases: [tp({
        supplier_match: { id: supplierRows(db)[0].id, name: 'ABC Wines', by: 'scm_party_code' },
        lines: [line({ scm_item_code: 'SC100', inventory_item_id: itemId, quantity: 12 })],
      })],
    });
    const r1 = commitTpPurchases(db, payload());
    const r2 = commitTpPurchases(db, payload());
    expect(r1.created.length).toBe(1);
    expect(r2.created.length).toBe(0);
    expect(r2.duplicates.length).toBe(1);
    const svc = new PurchaseService(db);
    svc.confirmPurchase(r1.created[0].purchase_id);
    expect(one(db, 'SELECT store_stock s FROM inventory_items WHERE id = ?', [itemId]).s).toBe(12);
    db.close();
  });

  // ---------- S–X: integrity ----------

  it('S. matched inventory fields are not overwritten by commit', () => {
    const db = freshDb();
    const itemId = addItem(db, { name: 'Brand X', scm: 'SC100', size: 750, mrp: 400 });
    commitTpPurchases(db, {
      purchases: [tp({ lines: [line({ scm_item_code: 'SC100', inventory_item_id: itemId, mrp: 999 })] })],
    });
    const item = one(db, 'SELECT name, mrp, bottle_size_ml FROM inventory_items WHERE id = ?', [itemId]);
    expect(item.name).toBe('Brand X');
    expect(item.mrp).toBe(400);          // file MRP 999 did NOT overwrite
    expect(item.bottle_size_ml).toBe(750);
    db.close();
  });

  it('T. scm_item_code is a supported match identifier', () => {
    const db = freshDb();
    addItem(db, { name: 'Different Name', scm: 'SC100' });
    const m = matchItem(itemRows(db), { scm_item_code: 'SC100', item_name: 'Brand X' });
    expect(m).toBeTruthy();
    expect(m.by).toBe('scm_item_code');
    db.close();
  });

  it('V. commit marks source via notes = TP import <tp>', () => {
    const db = freshDb();
    const res = commitTpPurchases(db, { purchases: [tp({ create_supplier: true, lines: [line({ create_new: true })] })] });
    const p = one(db, 'SELECT notes FROM purchases WHERE id = ?', [res.created[0].purchase_id]);
    expect(p.notes.startsWith('TP import')).toBe(true);
    db.close();
  });

  it('W. match carries store_stock for stock-preview math', () => {
    const db = freshDb();
    addItem(db, { name: 'Brand X', scm: 'SC100', store: 12, counter: 4 });
    const m = matchItem(itemRows(db), { scm_item_code: 'SC100', item_name: 'Brand X' });
    expect(m.store_stock).toBe(12);
    expect(m.counter_stock).toBe(4);
    // UI computes after = store_stock + quantity — never current_stock.
    db.close();
  });

  it('X. commit-created item has zero stock; confirm does not touch current_stock', () => {
    const db = freshDb();
    const res = commitTpPurchases(db, {
      purchases: [tp({ create_supplier: true, lines: [line({ create_new: true, scm_item_code: 'SC999', quantity: 6 })] })],
    });
    const item = one(db, "SELECT * FROM inventory_items WHERE scm_item_code = 'SC999'");
    expect(item.store_stock).toBe(0);
    expect(item.current_stock).toBe(0);
    const svc = new PurchaseService(db);
    svc.confirmPurchase(res.created[0].purchase_id);
    const after = one(db, 'SELECT store_stock, current_stock FROM inventory_items WHERE id = ?', [item.id]);
    expect(after.store_stock).toBe(6);
    // _syncCurrentStock keeps current_stock = store + counter on every write.
    expect(after.current_stock).toBe(6);
    db.close();
  });

  // ---------- P1 regression: create_new is authoritative over stale match ----------

  it('P1-A. size_mismatch + create_new + stale match → NEW item; confirm stocks new item only', () => {
    const db = freshDb();
    const itemA = addItem(db, { name: 'Brand X', scm: 'SC100', size: 750, store: 5, counter: 2, mrp: 400 });
    addSupplier(db, { name: 'ABC Wines', scm: 'SCM1' });
    const res = commitTpPurchases(db, {
      purchases: [tp({
        supplier_match: { id: supplierRows(db)[0].id, name: 'ABC Wines', by: 'scm_party_code' },
        lines: [line({
          scm_item_code: 'SC100', bottle_size_ml: 375, size: '375 ML (24)', case_size: 24,
          create_new: true, inventory_item_id: null,
          match: { id: itemA, name: 'Brand X', bottle_size_ml: 750, by: 'scm_item_code' },
        })],
      })],
    });
    expect(res.created.length).toBe(1);
    const pid = res.created[0].purchase_id;
    const pi = one(db, 'SELECT * FROM purchase_items WHERE purchase_id = ?', [pid]);
    // A NEW inventory_items row exists and the line points to it — not Item A.
    expect(pi.inventory_item_id).toBeTruthy();
    expect(pi.inventory_item_id).not.toBe(itemA);
    const newItem = one(db, 'SELECT * FROM inventory_items WHERE id = ?', [pi.inventory_item_id]);
    expect(newItem.bottle_size_ml).toBe(375);
    expect(newItem.store_stock).toBe(0); // zero stock before confirmation
    // Item A completely unchanged.
    const a = one(db, 'SELECT name, mrp, store_stock, counter_stock FROM inventory_items WHERE id = ?', [itemA]);
    expect(a.store_stock).toBe(5);
    expect(a.counter_stock).toBe(2);
    expect(a.mrp).toBe(400);
    // No stock movement at draft commit.
    expect(one(db, "SELECT COUNT(*) c FROM stock_movements WHERE reference_type='purchase' AND reference_id = ?", [pid]).c).toBe(0);
    // After confirmation stock lands on the NEW item; Item A stays put.
    const svc = new PurchaseService(db);
    svc.confirmPurchase(pid);
    expect(one(db, 'SELECT store_stock s FROM inventory_items WHERE id = ?', [newItem.id]).s).toBe(12);
    expect(one(db, 'SELECT store_stock s FROM inventory_items WHERE id = ?', [itemA]).s).toBe(5);
    db.close();
  });

  it('P1-B. ambiguous + create_new + stale match → new item created', () => {
    const db = freshDb();
    const a1 = addItem(db, { name: 'Brand X', size: 750 });
    addItem(db, { name: 'Brand X', size: 375 });
    const res = commitTpPurchases(db, {
      purchases: [tp({ create_supplier: true, lines: [line({
        scm_item_code: null, create_new: true, inventory_item_id: null,
        match: { id: a1, name: 'Brand X', bottle_size_ml: 750, by: 'name' },
      })] })],
    });
    const pi = one(db, 'SELECT inventory_item_id FROM purchase_items WHERE purchase_id = ?', [res.created[0].purchase_id]);
    expect(pi.inventory_item_id).toBeTruthy();
    expect(pi.inventory_item_id).not.toBe(a1);
    expect(one(db, 'SELECT COUNT(*) c FROM inventory_items WHERE name = ?', ['Brand X']).c).toBe(3);
    db.close();
  });

  it('P1-C. missing_data + create_new + stale match → new item created', () => {
    const db = freshDb();
    const itemA = addItem(db, { name: 'Brand X', scm: 'SC100' });
    const res = commitTpPurchases(db, {
      purchases: [tp({ create_supplier: true, lines: [line({
        scm_item_code: 'SC100', create_new: true, inventory_item_id: null,
        match: { id: itemA, name: 'Brand X', by: 'scm_item_code' },
      })] })],
    });
    const pi = one(db, 'SELECT inventory_item_id FROM purchase_items WHERE purchase_id = ?', [res.created[0].purchase_id]);
    expect(pi.inventory_item_id).toBeTruthy();
    expect(pi.inventory_item_id).not.toBe(itemA);
    db.close();
  });

  it('P1-D. create_new + accidental inventory_item_id → new item wins', () => {
    const db = freshDb();
    const itemA = addItem(db, { name: 'Brand X', scm: 'SC100' });
    const res = commitTpPurchases(db, {
      purchases: [tp({ create_supplier: true, lines: [line({
        create_new: true, inventory_item_id: itemA, item_name: 'Brand X New',
      })] })],
    });
    const pi = one(db, 'SELECT inventory_item_id FROM purchase_items WHERE purchase_id = ?', [res.created[0].purchase_id]);
    expect(pi.inventory_item_id).toBeTruthy();
    expect(pi.inventory_item_id).not.toBe(itemA);
    expect(one(db, 'SELECT name FROM inventory_items WHERE id = ?', [pi.inventory_item_id]).name).toBe('Brand X New');
    db.close();
  });

  it('P1-E. create_new + stale match (generic) → new item wins', () => {
    const db = freshDb();
    const itemA = addItem(db, { name: 'Brand X', scm: 'SC100' });
    const res = commitTpPurchases(db, {
      purchases: [tp({ create_supplier: true, lines: [line({
        create_new: true, match: { id: itemA, name: 'Brand X' },
      })] })],
    });
    const pi = one(db, 'SELECT inventory_item_id FROM purchase_items WHERE purchase_id = ?', [res.created[0].purchase_id]);
    expect(pi.inventory_item_id).toBeTruthy();
    expect(pi.inventory_item_id).not.toBe(itemA);
    db.close();
  });

  // ---------- precedence preservation ----------

  it('P1-F. explicit inventory_item_id still wins over stale match (match existing)', () => {
    const db = freshDb();
    const itemA = addItem(db, { name: 'Brand X', scm: 'SC100' });
    const itemB = addItem(db, { name: 'Brand X', scm: 'SC200', size: 375 });
    const res = commitTpPurchases(db, {
      purchases: [tp({ create_supplier: true, lines: [line({
        inventory_item_id: itemB, match: { id: itemA, name: 'Brand X' },
      })] })],
    });
    const pi = one(db, 'SELECT inventory_item_id FROM purchase_items WHERE purchase_id = ?', [res.created[0].purchase_id]);
    expect(pi.inventory_item_id).toBe(itemB);
    db.close();
  });

  it('P1-G. accept preview match (match.id only) → links the matched item', () => {
    const db = freshDb();
    const itemA = addItem(db, { name: 'Brand X', scm: 'SC100' });
    const res = commitTpPurchases(db, {
      purchases: [tp({ create_supplier: true, lines: [line({
        inventory_item_id: null, match: { id: itemA, name: 'Brand X' },
      })] })],
    });
    const pi = one(db, 'SELECT inventory_item_id FROM purchase_items WHERE purchase_id = ?', [res.created[0].purchase_id]);
    expect(pi.inventory_item_id).toBe(itemA);
    db.close();
  });

  it('P1-H. skip → no purchase_items row for that line', () => {
    const db = freshDb();
    const res = commitTpPurchases(db, {
      purchases: [tp({ create_supplier: true, lines: [line({ skip: true }), line({ create_new: true, item_name: 'Kept' })] })],
    });
    const items = all(db, 'SELECT * FROM purchase_items WHERE purchase_id = ?', [res.created[0].purchase_id]);
    expect(items.length).toBe(1);
    expect(items[0].item_name).toBe('Kept');
    db.close();
  });

  // ---------- P2 regression: qty<=0 can never create a stuck draft ----------

  it('P2-A. qty = 0 non-skipped → commit throws, nothing persisted', () => {
    const db = freshDb();
    const before = {
      p: one(db, 'SELECT COUNT(*) c FROM purchases').c,
      i: one(db, 'SELECT COUNT(*) c FROM inventory_items').c,
      s: one(db, 'SELECT COUNT(*) c FROM suppliers').c,
    };
    expect(() => commitTpPurchases(db, {
      purchases: [tp({ create_supplier: true, lines: [line({ quantity: 0, create_new: true })] })],
    })).toThrow(/invalid quantity/);
    expect(one(db, 'SELECT COUNT(*) c FROM purchases').c).toBe(before.p);
    expect(one(db, 'SELECT COUNT(*) c FROM inventory_items').c).toBe(before.i);
    expect(one(db, 'SELECT COUNT(*) c FROM suppliers').c).toBe(before.s);
    db.close();
  });

  it('P2-B. qty < 0 non-skipped → commit throws', () => {
    const db = freshDb();
    expect(() => commitTpPurchases(db, {
      purchases: [tp({ create_supplier: true, lines: [line({ quantity: -5, create_new: true })] })],
    })).toThrow(/invalid quantity/);
    db.close();
  });

  it('P2-C. missing qty non-skipped → commit throws', () => {
    const db = freshDb();
    expect(() => commitTpPurchases(db, {
      purchases: [tp({ create_supplier: true, lines: [line({ quantity: null, create_new: true })] })],
    })).toThrow(/invalid quantity/);
    db.close();
  });

  it('P2-D. qty = 0 skipped → commits fine, line excluded', () => {
    const db = freshDb();
    const res = commitTpPurchases(db, {
      purchases: [tp({ create_supplier: true, lines: [line({ quantity: 0, skip: true }), line({ create_new: true, item_name: 'Kept' })] })],
    });
    expect(res.created.length).toBe(1);
    const items = all(db, 'SELECT * FROM purchase_items WHERE purchase_id = ?', [res.created[0].purchase_id]);
    expect(items.length).toBe(1);
    expect(items[0].item_name).toBe('Kept');
    db.close();
  });

  // ---------- summary counts ----------

  it('summary counts: per-status + estimates', () => {
    const db = freshDb();
    addItem(db, { name: 'Brand X', scm: 'SC100', size: 750 });
    addItem(db, { name: 'Dup Name', size: 750 });
    addItem(db, { name: 'Dup Name', size: 375 });
    const enriched = enrichTpPreview({
      purchases: [tp({
        lines: [
          line({ scm_item_code: 'SC100' }),                                   // matched
          line({ item_name: 'Brand New', scm_item_code: 'NB1' }),             // new
          line({ item_name: 'Dup Name', scm_item_code: null }),               // ambiguous
          line({ item_name: '', quantity: 5 }),                               // missing_data
        ],
      })],
      suppliers: supplierRows(db), items: itemRows(db), existingPurchases: purchaseRows(db),
    });
    expect(enriched.matched_lines).toBe(1);
    expect(enriched.new_lines).toBe(1);
    expect(enriched.ambiguous_lines).toBe(1);
    expect(enriched.missing_data_lines).toBe(1);
    expect(enriched.pending_lines).toBe(2);
    expect(enriched.est_bottles).toBe(12 * 3 + 5);
    db.close();
  });
});
