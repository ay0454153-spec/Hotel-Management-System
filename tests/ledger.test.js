// tests/ledger.test.js — private register (alt ledger) write-path + visibility.
// In-memory DBs only; exercises the real migration chain (db.js exports
// runMigrations) and BillingTransactionService. Never touches production.
const { getSql, one, all } = require('./db-helpers');
const { SCHEMA } = require('../database/schema');
const { runMigrations } = require('../database/db');
const { BillService } = require('../services/commercial/BillService');
const { BillingTransactionService } = require('../services/commercial/BillingTransactionService');
const { visClause, altVisible, altPrefix, ALT_REASON } = require('../electron/utils/ledger');

let SQL;
beforeAll(async () => { SQL = await getSql(); });

// Fresh schema already carries ledger natively; runMigrations adds the
// settings rows, bill_sequences 'C-' row, and the seeded Cabin tables.
function freshDb() {
  const db = new SQL.Database();
  db.run(SCHEMA);
  runMigrations(db);
  return db;
}

function seedOwner(db) {
  db.run("INSERT INTO users (name, pin, role, is_active) VALUES ('Owner', '1234', 'owner', 1)");
}
function seedLiquor(db) {
  db.run("INSERT INTO inventory_items (name, unit, current_stock, is_liquor, bottle_size_ml, counter_stock) VALUES ('Test Whisky','bottles',10,1,750,10)");
  db.run("INSERT INTO categories (name) VALUES ('Liquor')");
  const cat = one(db, "SELECT id FROM categories WHERE name='Liquor'");
  const inv = one(db, "SELECT id FROM inventory_items WHERE name='Test Whisky'");
  db.run(
    'INSERT INTO menu_items (name, price, category_id, inventory_item_id, is_available, peg_size_ml) VALUES (?,?,?,?,1,60)',
    ['Test Whisky 60ml', 120, cat.id, inv.id]
  );
  const mi = one(db, "SELECT id, peg_size_ml, inventory_item_id FROM menu_items WHERE name='Test Whisky 60ml'");
  return mi;
}

// Same shape PosScreen sends: ids + size fields resolved on the client, never
// undefined (sql.js rejects undefined binds — null must be explicit).
function posItem(mi, qty = 1) {
  return {
    menu_item_id: mi.id, name: 'Test Whisky 60ml', quantity: qty, unit_price: 120,
    inventory_item_id: mi.inventory_item_id, peg_size_ml: mi.peg_size_ml,
    bottle_size_ml: null,
  };
}
function seedFood(db) {
  db.run("INSERT INTO categories (name) VALUES ('Food')");
  const cat = one(db, "SELECT id FROM categories WHERE name='Food'");
  db.run(
    "INSERT INTO menu_items (name, price, category_id, is_available) VALUES ('Paneer', 200, ?, 1)",
    [cat.id]
  );
  return one(db, "SELECT id FROM menu_items WHERE name='Paneer'");
}
function altTable(db) {
  return one(db, "SELECT id, ledger FROM tables WHERE table_number='C1'");
}

describe('Alt ledger — migration 44 + schema', () => {
  it('seeds four Cabin tables tagged ledger=1 on floor Cabin', () => {
    const db = freshDb();
    const rows = all(db, "SELECT table_number, floor_name, ledger FROM tables WHERE ledger=1 ORDER BY table_number");
    expect(rows.map(r => r.table_number)).toEqual(['C1', 'C2', 'C3', 'C4']);
    expect(rows.every(r => r.floor_name === 'Cabin')).toBe(true);
  });

  it('registers the parallel C- bill series + settings keys', () => {
    const db = freshDb();
    expect(one(db, "SELECT prefix, next_number FROM bill_sequences WHERE prefix='C-'").next_number).toBe(1);
    expect(one(db, "SELECT value FROM settings WHERE key='ledger_alt_visible'").value).toBe('false');
    expect(one(db, "SELECT value FROM settings WHERE key='ledger_alt_prefix'").value).toBe('C');
  });
});

describe('Alt ledger — billing write path', () => {
  it('bills on alt tables get a C- number and ledger=1 stamps', () => {
    const db = freshDb();
    const liq = seedLiquor(db);
    const t = altTable(db);
    const svc = new BillingTransactionService(db);
    const bill = svc.generateBill({
      tableId: t.id, userId: null,
      items: [posItem(liq, 2)],
      totals: {},
      idempotencyKey: 'alt-bill-1',
    });
    expect(bill.billNumber).toMatch(/^C-\d{4}$/);
    expect(Number(one(db, 'SELECT ledger FROM bills WHERE id=?', [bill.billId]).ledger)).toBe(1);
    expect(Number(one(db, 'SELECT ledger FROM orders WHERE id=?', [bill.orderId]).ledger)).toBe(1);
  });

  it('main-register bills keep the normal series', () => {
    const db = freshDb();
    db.run("INSERT INTO tables (table_number, floor_name, ledger) VALUES ('G1','Ground Floor',0)");
    db.run("INSERT INTO settings (key, value) VALUES ('bill_prefix','BILL')");
    const liq = seedLiquor(db);
    const t = one(db, "SELECT id FROM tables WHERE table_number='G1'");
    const svc = new BillingTransactionService(db);
    const bill = svc.generateBill({
      tableId: t.id, userId: null,
      items: [posItem(liq, 1)],
      totals: {},
      idempotencyKey: 'main-bill-1',
    });
    expect(bill.billNumber).toMatch(/^BILL-/);
    expect(Number(one(db, 'SELECT ledger FROM bills WHERE id=?', [bill.billId]).ledger || 0)).toBe(0);
  });

  it('rejects non-liquor items on alt tables (ALT_LIQUOR_ONLY)', () => {
    const db = freshDb();
    const liq = seedLiquor(db);
    const food = seedFood(db);
    const t = altTable(db);
    const svc = new BillingTransactionService(db);
    expect(() => svc.generateBill({
      tableId: t.id, userId: null,
      items: [{ menu_item_id: food.id, name: 'Paneer', quantity: 1, unit_price: 200 }],
      totals: {},
      idempotencyKey: 'alt-bill-food',
    })).toThrow(/liquor items only/i);
  });
});

describe('Alt ledger — visibility helpers', () => {
  it('visClause filters alt rows when the register is hidden, pass-through when on', () => {
    const db = freshDb();
    expect(visClause(db, 'bills', 'b')).toMatch(/ledger/);   // hidden → filter clause
    db.run("UPDATE settings SET value='true' WHERE key='ledger_alt_visible'");
    expect(altVisible(db)).toBe(true);
    expect(visClause(db, 'bills', 'b')).toBe('');            // visible → no clause
  });

  it('altPrefix reads the configured prefix', () => {
    const db = freshDb();
    expect(altPrefix(db)).toBe('C');
    db.run("UPDATE settings SET value='X' WHERE key='ledger_alt_prefix'");
    expect(altPrefix(db)).toBe('X');
  });

  it('ALT_REASON is the exempt-pool marker used by the excise replay', () => {
    expect(ALT_REASON).toBe('sale_ntp');
  });
});
