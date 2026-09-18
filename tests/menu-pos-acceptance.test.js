// tests/menu-pos-acceptance.test.js — POS acceptance for imported client food menu.
// Exercises the REAL billing path (BillingTransactionService.generateBill) on a
// migrated in-memory DB. Verifies price snapshot, subtotal/total, and that food
// items never consume stock. Never touches production.
const { getSql, one, all } = require('./db-helpers');
const { SCHEMA } = require('../database/schema');
const { MIGRATIONS: phase1Migrations } = require('../database/phase1_foundation_migrations');
const { BillingTransactionService } = require('../services/commercial/BillingTransactionService');

let SQL;
beforeAll(async () => { SQL = await getSql(); });

function freshDb() {
  const db = new SQL.Database();
  db.run(SCHEMA);
  for (const m of phase1Migrations) m.up(db);
  seed(db);
  return db;
}

function seed(db) {
  db.run("INSERT INTO users (id, name, email, password_hash, role) VALUES (1, 'Admin', 'a@t.com', 'h', 'owner')");
  db.run("INSERT INTO tables (id, table_number, floor_name, status) VALUES (1, 'T1', 'Ground', 'available')");
  // imported client categories (id>=10) + a liquor category
  db.run("INSERT INTO categories (id, name) VALUES (3,'Liquor'),(10,'SPECIAL NON VEG'),(11,'NON VEG STARTER'),(23,'VEG BHAJI')");
  // a liquor item (inventory-linked) + imported food items (no inventory link)
  db.run("INSERT INTO inventory_items (id,name,category,current_stock,store_stock,counter_stock,unit,is_liquor,bottle_size_ml) VALUES (1,'Whisky','Liquor',10,5,5,'bottles',1,750)");
  db.run("INSERT INTO menu_items (id,name,price,category_id,inventory_item_id,peg_size_ml,is_available) VALUES (1,'Whisky 90ml',200,3,1,90,1)");
  // imported food items — mirror the real import shape (no inventory, no peg)
  db.run("INSERT INTO menu_items (id,name,price,category_id,inventory_item_id,peg_size_ml,is_available) VALUES (384,'Chicken Masala',150,10,NULL,NULL,1)");
  db.run("INSERT INTO menu_items (id,name,price,category_id,inventory_item_id,peg_size_ml,is_available) VALUES (403,'Chicken Masala',150,11,NULL,NULL,1)");
  db.run("INSERT INTO menu_items (id,name,price,category_id,inventory_item_id,peg_size_ml,is_available) VALUES (500,'Dal Fry',110,23,NULL,NULL,1)");
  db.run("INSERT INTO settings (key, value) VALUES ('bill_prefix','BILL')");
  db.run("INSERT INTO bill_sequences (prefix, next_number) VALUES ('BILL-',1)");
}

const foodItems = () => ([
  { menu_item_id: 384, name: 'Chicken Masala', quantity: 2, unit_price: 150, is_liquor: false, inventory_item_id: null, peg_size_ml: null },
  { menu_item_id: 500, name: 'Dal Fry', quantity: 1, unit_price: 110, is_liquor: false, inventory_item_id: null, peg_size_ml: null },
]);

describe('POS acceptance — imported food menu billing path', () => {
  it('generates a bill with correct order_items + bill_items price snapshots', () => {
    const db = freshDb();
    const svc = new BillingTransactionService(db);
    const items = foodItems();
    const subtotal = items.reduce((s, i) => s + i.unit_price * i.quantity, 0); // 410
    const res = svc.generateBill({
      tableId: 1, userId: 1, items,
      totals: { subtotal, food_subtotal: subtotal, liquor_subtotal: 0, gst_percent: 5, gst_amount: subtotal * 0.05, food_gst_percent: 5, food_gst_amount: subtotal * 0.05, liquor_excise_percent: 0, liquor_excise_amount: 0, discount_type: 'none', discount_value: 0, discount_amount: 0, grand_total: subtotal * 1.05 },
      paymentMethod: 'cash', idempotencyKey: 't1',
    });
    expect(res.billId).toBeTruthy();
    // order_items snapshot = client price
    const oi = all(db, 'SELECT * FROM order_items WHERE order_id=? ORDER BY menu_item_id', [res.orderId]);
    expect(oi.length).toBe(2);
    expect(oi.find(x => x.menu_item_id === 384).unit_price).toBe(150);
    expect(oi.find(x => x.menu_item_id === 500).unit_price).toBe(110);
    // bill_items snapshot = client price + correct line_total
    const bi = all(db, 'SELECT * FROM bill_items WHERE bill_id=? ORDER BY menu_item_id', [res.billId]);
    expect(bi.length).toBe(2);
    const cm = bi.find(x => x.menu_item_id === 384);
    expect(cm.unit_price).toBe(150);
    expect(cm.line_total).toBe(300);
    expect(cm.item_name_snapshot).toBe('Chicken Masala');
    db.close();
  });

  it('does NOT consume stock for food items (no inventory_item_id)', () => {
    const db = freshDb();
    const svc = new BillingTransactionService(db);
    const before = one(db, 'SELECT COUNT(*) c FROM stock_movements').c;
    svc.generateBill({ tableId: 1, userId: 1, items: foodItems(), totals: { subtotal: 410, grand_total: 410 }, paymentMethod: 'cash', idempotencyKey: 't2' });
    expect(one(db, 'SELECT COUNT(*) c FROM stock_movements').c).toBe(before); // no movement
    expect(one(db, 'SELECT counter_stock FROM inventory_items WHERE id=1').counter_stock).toBe(5); // liquor untouched
    db.close();
  });

  it('DOES consume stock for a liquor item (regression — liquor path intact)', () => {
    const db = freshDb();
    const svc = new BillingTransactionService(db);
    svc.generateBill({ tableId: 1, userId: 1, items: [{ menu_item_id: 1, name: 'Whisky 90ml', quantity: 1, unit_price: 200, is_liquor: true, inventory_item_id: 1, peg_size_ml: 90 }], totals: { subtotal: 200, grand_total: 200 }, paymentMethod: 'cash', idempotencyKey: 't3' });
    expect(one(db, 'SELECT COUNT(*) c FROM stock_movements').c).toBeGreaterThan(0); // liquor consumed
    db.close();
  });

  it('price snapshot is immutable — master price change does not rewrite order/bill', () => {
    const db = freshDb();
    const svc = new BillingTransactionService(db);
    const res = svc.generateBill({ tableId: 1, userId: 1, items: foodItems(), totals: { subtotal: 410, grand_total: 410 }, paymentMethod: 'cash', idempotencyKey: 't4' });
    // change master price AFTER billing
    db.run('UPDATE menu_items SET price=999 WHERE id=384');
    const oi = one(db, 'SELECT unit_price FROM order_items WHERE order_id=? AND menu_item_id=384', [res.orderId]);
    const bi = one(db, 'SELECT unit_price FROM bill_items WHERE bill_id=? AND menu_item_id=384', [res.billId]);
    expect(oi.unit_price).toBe(150); // snapshot preserved
    expect(bi.unit_price).toBe(150); // snapshot preserved
    db.close();
  });

  it('same-name items in two categories bill as distinct line items', () => {
    const db = freshDb();
    const svc = new BillingTransactionService(db);
    const items = [
      { menu_item_id: 384, name: 'Chicken Masala', quantity: 1, unit_price: 150, is_liquor: false, inventory_item_id: null, peg_size_ml: null },
      { menu_item_id: 403, name: 'Chicken Masala', quantity: 1, unit_price: 150, is_liquor: false, inventory_item_id: null, peg_size_ml: null },
    ];
    const res = svc.generateBill({ tableId: 1, userId: 1, items, totals: { subtotal: 300, grand_total: 300 }, paymentMethod: 'cash', idempotencyKey: 't5' });
    const bi = all(db, 'SELECT * FROM bill_items WHERE bill_id=?', [res.billId]);
    expect(bi.length).toBe(2);
    expect(new Set(bi.map(b => b.menu_item_id)).size).toBe(2); // distinct ids
    db.close();
  });
});
