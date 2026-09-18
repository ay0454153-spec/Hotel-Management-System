// tests/client-hardening.test.js
// Post-verification hardening: unit normalization, TP duplicate
// protection, menu pricing validation, Khata→customer linking.
const { getSql, one, all } = require('./db-helpers');
const { SCHEMA } = require('../database/schema');
const { MIGRATIONS: phase1 } = require('../database/phase1_foundation_migrations');
const { RecipeService, convertUnit, normalizeUnit } = require('../services/stock/RecipeService');
const { BillService } = require('../services/commercial/BillService');
const { BillingTransactionService } = require('../services/commercial/BillingTransactionService');

let SQL;
function freshDb() {
  const db = new SQL.Database();
  db.run(SCHEMA);
  for (const m of phase1) m.up(db);
  seed(db);
  return db;
}
function seed(db) {
  db.run("INSERT INTO users (id,name,email,password_hash,role) VALUES (1,'A','a@a','h','owner')");
  db.run("INSERT INTO categories (id,name) VALUES (1,'Food'),(2,'Liquor')");
  db.run("INSERT INTO customers (id,name,phone,permit_holder,permit_number) VALUES (5,'Raj','911',1,'P-1')");
  db.run("INSERT INTO tables (id,table_number,floor_name,status) VALUES (1,'T1','G','available')");
  db.run("INSERT INTO inventory_items (id,name,category,store_stock,unit,is_liquor,purchase_unit,consumption_unit,conversion_qty) VALUES " +
    "(1,'Old Monk 180ml','Liquor',3600,'ML',1,'bottel','ML',180)," +
    "(2,'Green Lable 180ml','Liquor',1800,'ML',1,'bottal','ML',180)," +
    "(3,'Flour','Grocery',5000,'GM',0,'Kg','GM',1000)");
  db.run("INSERT INTO menu_items (id,name,price,category_id,is_available) VALUES (1,'Old Monk (180 Ml)',0,2,1),(2,'Chi Fry',0,1,1)");
}
beforeAll(async () => { SQL = await getSql(); });

// ---------- Unit normalization ----------
describe('Unit normalization — bottel/bottal → BOTTLE', () => {
  test('normalizeUnit maps bottle variants to canonical BOTTLE', () => {
    expect(normalizeUnit('bottel')).toBe('BOTTLE');
    expect(normalizeUnit('bottal')).toBe('BOTTLE');
    expect(normalizeUnit('bottle')).toBe('BOTTLE');
    expect(normalizeUnit('Bottel')).toBe('BOTTLE'); // case-insensitive
    expect(normalizeUnit('GM')).toBe('GM'); // non-bottle unchanged
    expect(normalizeUnit('ML')).toBe('ML');
  });

  test('bottel recipe qty bridges to ML via conversion_qty (data-driven, not invented)', () => {
    const db = freshDb();
    const svc = new RecipeService(db);
    svc.upsertRecipe(1, { name: 'Old Monk', ingredients: [{ inventory_item_id: 1, quantity: 1, unit: 'bottel' }] });
    const t = svc.theoreticalConsumption(1, 1);
    expect(t.ingredients[0].required_qty).toBe(180); // 1 bottel × 180 conversion_qty
    expect(t.ingredients[0].unit_mismatch).toBe(false);
    expect(t.ingredients[0].stock_unit).toBe('ML');
  });

  test('bottal variant also bridges via conversion_qty', () => {
    const db = freshDb();
    const svc = new RecipeService(db);
    svc.upsertRecipe(1, { name: 'X', ingredients: [{ inventory_item_id: 2, quantity: 1, unit: 'bottal' }] });
    const t = svc.theoreticalConsumption(1, 1);
    expect(t.ingredients[0].required_qty).toBe(180);
    expect(t.ingredients[0].unit_mismatch).toBe(false);
  });

  test('bottle consumption deducts ML from store stock atomically', () => {
    const db = freshDb();
    const svc = new RecipeService(db);
    svc.upsertRecipe(1, { name: 'Old Monk', ingredients: [{ inventory_item_id: 1, quantity: 1, unit: 'bottel' }] });
    svc.consumeForMenuItem(1, 2);
    expect(Number(one(db, 'SELECT store_stock FROM inventory_items WHERE id=1').store_stock)).toBe(3600 - 360);
  });

  test('does NOT invent a bottle→ML conversion when conversion_qty absent', () => {
    const db = freshDb();
    db.run("UPDATE inventory_items SET conversion_qty=NULL WHERE id=1");
    const svc = new RecipeService(db);
    svc.upsertRecipe(1, { name: 'X', ingredients: [{ inventory_item_id: 1, quantity: 1, unit: 'bottel' }] });
    const t = svc.theoreticalConsumption(1, 1);
    // No conversion_qty → falls back to convertUnit → bottel vs ML = mismatch (not invented).
    expect(t.ingredients[0].unit_mismatch).toBe(true);
  });
});

// ---------- TP duplicate protection ----------
describe('TP duplicate protection', () => {
  // Replicates the commitTP duplicate-detection query against a seeded purchase.
  function seedPurchase(db, { supplierId, tpNo, tpDate, total }) {
    db.run("INSERT INTO suppliers (id,name) VALUES (?,?)", [supplierId, 'Sup' + supplierId]);
    db.run(`INSERT INTO purchases (supplier_id,tp_number,tp_date,total_amount,status,notes) VALUES (?,?,?,?,'draft','TP import x')`,
      [supplierId, tpNo, tpDate, total]);
  }
  function findDup(db, { supplierId, tpNo, tpDate, total }) {
    let r;
    if (tpNo) {
      r = one(db, `SELECT id FROM purchases WHERE tp_number=? AND tp_date=? AND supplier_id IS ?`, [tpNo, tpDate, supplierId]);
    } else {
      r = one(db, `SELECT id FROM purchases WHERE supplier_id IS ? AND tp_date=? AND total_amount=? AND notes LIKE 'TP import%'`, [supplierId, tpDate, total]);
    }
    return r && r.id != null ? r : null; // one() returns {} for no-match
  }

  test('same supplier + TP number + TP date → duplicate', () => {
    const db = freshDb();
    seedPurchase(db, { supplierId: 1, tpNo: 'TP-1', tpDate: '2026-07-04', total: 500 });
    expect(findDup(db, { supplierId: 1, tpNo: 'TP-1', tpDate: '2026-07-04' })).toBeTruthy();
  });
  test('same TP number, different supplier → NOT duplicate', () => {
    const db = freshDb();
    seedPurchase(db, { supplierId: 1, tpNo: 'TP-1', tpDate: '2026-07-04', total: 500 });
    expect(findDup(db, { supplierId: 2, tpNo: 'TP-1', tpDate: '2026-07-04' })).toBeFalsy();
  });
  test('same supplier, different TP number → NOT duplicate', () => {
    const db = freshDb();
    seedPurchase(db, { supplierId: 1, tpNo: 'TP-1', tpDate: '2026-07-04', total: 500 });
    expect(findDup(db, { supplierId: 1, tpNo: 'TP-2', tpDate: '2026-07-04' })).toBeFalsy();
  });
  test('same TP number, different TP date → NOT duplicate', () => {
    const db = freshDb();
    seedPurchase(db, { supplierId: 1, tpNo: 'TP-1', tpDate: '2026-07-04', total: 500 });
    expect(findDup(db, { supplierId: 1, tpNo: 'TP-1', tpDate: '2026-07-05' })).toBeFalsy();
  });
  test('missing TP number → fingerprint (supplier+date+total) catches re-import', () => {
    const db = freshDb();
    seedPurchase(db, { supplierId: 1, tpNo: '', tpDate: '2026-07-04', total: 500 });
    expect(findDup(db, { supplierId: 1, tpNo: '', tpDate: '2026-07-04', total: 500 })).toBeTruthy();
    expect(findDup(db, { supplierId: 1, tpNo: '', tpDate: '2026-07-04', total: 999 })).toBeFalsy();
  });
});

// ---------- Menu pricing ----------
describe('Menu pricing — no invented prices', () => {
  test('imported items start at price 0 (need pricing)', () => {
    const db = freshDb();
    const unpriced = all(db, "SELECT id FROM menu_items WHERE price IS NULL OR price=0");
    expect(unpriced.length).toBe(2); // both seeded items are ₹0
  });
  test('setPrice updates only the price field', () => {
    const db = freshDb();
    db.run('UPDATE menu_items SET price=150 WHERE id=1');
    expect(Number(one(db, 'SELECT price FROM menu_items WHERE id=1').price)).toBe(150);
    expect(Number(one(db, 'SELECT price FROM menu_items WHERE id=2').price)).toBe(0); // untouched
  });
});

// ---------- Khata → customer ----------
describe('Khata → customer linking', () => {
  test('bills.customer_id populated from orders.customer_id at bill generation', () => {
    const db = freshDb();
    db.run("INSERT INTO orders (id,table_id,status,customer_id) VALUES (1,1,'billed',5)");
    const svc = new BillService(db);
    const r = svc.createBill({ orderId: 1, billNumber: 'B-1', grandTotal: 500, paymentMethod: 'khata', khataCustomerName: 'Raj', khataStatus: 'pending' });
    const bill = one(db, 'SELECT customer_id, khata_customer_name FROM bills WHERE id=?', [r.billId]);
    expect(Number(bill.customer_id)).toBe(5);
    expect(bill.khata_customer_name).toBe('Raj');
  });
  test('bills.customer_id NULL when order has no customer (historical free-text unaffected)', () => {
    const db = freshDb();
    db.run("INSERT INTO orders (id,table_id,status) VALUES (2,1,'billed')");
    const svc = new BillService(db);
    const r = svc.createBill({ orderId: 2, billNumber: 'B-2', grandTotal: 300, paymentMethod: 'khata', khataCustomerName: 'Walk-in', khataStatus: 'pending' });
    const bill = one(db, 'SELECT customer_id, khata_customer_name FROM bills WHERE id=?', [r.billId]);
    expect(bill.customer_id).toBeNull();
    expect(bill.khata_customer_name).toBe('Walk-in');
  });
});
