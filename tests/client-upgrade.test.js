// tests/client-upgrade.test.js
// Client-upgrade features: tax profiles, TP parsing, unit conversion,
// recipe/BOM resolution + atomic consumption, customer records, and
// historical-bill preservation across imports.
const { getSql, one, all } = require('./db-helpers');
const { SCHEMA } = require('../database/schema');
const { MIGRATIONS: phase1Migrations } = require('../database/phase1_foundation_migrations');
const { TaxService } = require('../services/commercial/TaxService');
const { RecipeService, convertUnit } = require('../services/stock/RecipeService');
const { StockService } = require('../services/stock/StockService');
const { parseTpHtml, groupIntoPurchases } = require('../electron/utils/tpParser');

let SQL;
function freshDb() {
  const db = new SQL.Database();
  db.run(SCHEMA);
  for (const m of phase1Migrations) m.up(db);
  seed(db);
  return db;
}
function seed(db) {
  db.run("INSERT INTO users (id, name, email, password_hash, role) VALUES (1, 'Admin', 'a@t.com', 'h', 'owner')");
  db.run("INSERT INTO categories (id, name) VALUES (1, 'Food'), (2, 'Liquor')");
  db.run("INSERT INTO inventory_items (id, name, category, current_stock, store_stock, counter_stock, unit, is_liquor, purchase_unit, consumption_unit, conversion_qty, cost_per_unit) VALUES " +
    "(1, 'Flour', 'Grocery', 5000, 5000, 0, 'GM', 0, 'Kg', 'GM', 1000, 40)," +
    "(2, 'Soya Sauce', 'Grocery', 2000, 2000, 0, 'ML', 0, 'ltr', 'ML', 1000, 100)," +
    "(3, 'Whisky', 'Liquor', 10, 10, 5, 'bottles', 1, 'bottal', 'NOS', 1, 500)");
  db.run("INSERT INTO menu_items (id, name, price, category_id, inventory_item_id, is_available) VALUES " +
    "(1, 'Chi Crispy', 200, 1, NULL, 1), (2, 'Whisky 90ml', 250, 2, 3, 1)");
}

beforeAll(async () => { SQL = await getSql(); });

// ---------- TaxService ----------
describe('TaxService — profiles & computation', () => {
  test('creates a profile with components', () => {
    const db = freshDb();
    const svc = new TaxService(db);
    const p = svc.createProfile({ name: 'GST 5%', total_percent: 5, components: [{ name: 'CGST', percent: 2.5 }, { name: 'SGST', percent: 2.5 }] });
    expect(p.name).toBe('GST 5%');
    expect(p.components).toHaveLength(2);
    expect(p.components.map(c => c.name)).toEqual(['CGST', 'SGST']);
  });

  test('resolveRate falls back to flat rate when no profile mapped', () => {
    const db = freshDb();
    const svc = new TaxService(db);
    const r = svc.resolveRate(1, { isLiquor: false, foodPct: 5, liquorPct: 28 });
    expect(r.source).toBe('flat');
    expect(r.percent).toBe(5);
    const rl = svc.resolveRate(2, { isLiquor: true, foodPct: 5, liquorPct: 28 });
    expect(rl.percent).toBe(28);
  });

  test('resolveRate uses mapped category profile', () => {
    const db = freshDb();
    const svc = new TaxService(db);
    const p = svc.createProfile({ name: 'GST 18%', total_percent: 18, components: [{ name: 'CGST', percent: 9 }, { name: 'SGST', percent: 9 }] });
    svc.setCategoryProfile(1, p.id);
    const r = svc.resolveRate(1, { isLiquor: false, foodPct: 5, liquorPct: 28 });
    expect(r.source).toBe('profile');
    expect(r.percent).toBe(18);
    expect(r.profileId).toBe(p.id);
  });

  test('compute totals + component breakdown', () => {
    const db = freshDb();
    const svc = new TaxService(db);
    const p = svc.createProfile({ name: 'GST 5%', total_percent: 5, components: [{ name: 'CGST', percent: 2.5 }, { name: 'SGST', percent: 2.5 }] });
    svc.setCategoryProfile(1, p.id);
    const res = svc.compute([
      { quantity: 2, unit_price: 100, category_id: 1, is_liquor: false }, // 200 @5% = 10
      { quantity: 1, unit_price: 200, category_id: 2, is_liquor: true },  // 200 @28% = 56
    ], { foodPct: 5, liquorPct: 28 });
    expect(res.total).toBe(66);
    expect(res.food).toBe(10);
    expect(res.liquor).toBe(56);
    // CGST+SGST on the food line (200 base): 2.5% each = 5 each
    const cgst = res.breakdown.find(b => b.name === 'CGST');
    expect(cgst.amount).toBe(5);
  });

  test('compute applies discount proportionally', () => {
    const db = freshDb();
    const svc = new TaxService(db);
    const res = svc.compute([{ quantity: 1, unit_price: 100, category_id: 1, is_liquor: false }], { discountAmount: 50, foodPct: 10, liquorPct: 28 });
    // 100 base, 50% discount ratio -> 50 taxable -> 10% = 5
    expect(res.total).toBe(5);
  });

  test('refuses to delete a profile mapped to a category', () => {
    const db = freshDb();
    const svc = new TaxService(db);
    const p = svc.createProfile({ name: 'X', total_percent: 5, components: [] });
    svc.setCategoryProfile(1, p.id);
    expect(() => svc.deleteProfile(p.id)).toThrow(/assigned to categories/);
  });
});

// ---------- TP parser ----------
describe('TP parser — HTML-table .xls', () => {
  const html = `<table><tr><td colspan='27'>Licensee: HOTEL DIPALI (696)</td></tr><tr><td colspan='27'>TP Details</td></tr>` +
    `<td>Received Date</td><td>Auto TP No</td><td>Manual TP No</td><td>TP Date</td><td>District</td><td>SCM Party Code</td><td>Party Name</td><td>SrNo</td><td>SCM Item Code</td><td>Item Name</td><td>Size</td><td>Qty (Cases)</td><td>Qty (Bottles)</td><td>Batch No</td><td>Mfg. Month</td><td>MRP</td><td>B.L.</td><td>V/v %</td><td>Total Bot. Qty</td><td>Transporter Name</td><td>Transporter Address</td><td>Route</td><td>Vehicle No</td><td>Driver Name</td><td>Driver Mob. No</td><td>Driver Lic. No.</td><td>Driver City</td></tr>` +
    `<td>04-Jul-2026</td><td>FL119755-040726/11097</td><td>11098</td><td>04-Jul-2026</td><td>Nashik</td><td>SCM001</td><td>RAJASTHAN LIQUORS</td><td>1</td><td>SCMLS0019503</td><td>BALLANTINE'S FINEST</td><td>200 ML (24)</td><td>0.00</td><td>6.00</td><td>LKMX0838</td><td>Feb-2026</td><td>680.00</td><td>1.20</td><td>43.0</td><td>6.00</td><td>AMOL TILE</td><td>MOHGAON</td><td>VIA SHINDE</td><td>MH15JC2234</td><td>AMOL</td><td>9112495114</td><td>MH1520160021975</td><td>NASHIK</td></tr></table>`;

  test('parses header + data row', () => {
    const p = parseTpHtml(html);
    expect(p.licensee).toContain('HOTEL DIPALI');
    expect(p.rows).toHaveLength(1);
    const r = p.rows[0];
    expect(r.auto_tp_no).toBe('FL119755-040726/11097');
    expect(r.scm_item_code).toBe('SCMLS0019503');
    expect(r.bottle_size_ml).toBe(200);
    expect(r.case_size).toBe(24);
    expect(r.mrp).toBe(680);
    expect(r.abv_percent).toBe(43);
  });

  test('groups rows into purchases by Auto TP No', () => {
    const g = groupIntoPurchases(parseTpHtml(html));
    expect(g.purchases).toHaveLength(1);
    expect(g.purchases[0].auto_tp_no).toBe('FL119755-040726/11097');
    expect(g.purchases[0].party_name).toBe('RAJASTHAN LIQUORS');
    expect(g.purchases[0].lines[0].quantity).toBe(6);
    expect(g.purchases[0].transporter_name).toBe('AMOL TILE');
  });
});

// ---------- Unit conversion ----------
describe('Unit conversion', () => {
  test('weight/volume/count conversions', () => {
    expect(convertUnit(1, 'Kg', 'GM')).toBe(1000);
    expect(convertUnit(150, 'GM', 'Kg')).toBe(0.15);
    expect(convertUnit(1, 'ltr', 'ML')).toBe(1000);
    expect(convertUnit(2, 'NOS', 'Piece')).toBe(2);
  });
  test('incompatible units return null', () => {
    expect(convertUnit(5, 'GM', 'ML')).toBeNull();
    expect(convertUnit(5, 'Kg', 'Piece')).toBeNull();
  });
});

// ---------- RecipeService ----------
describe('RecipeService — BOM resolution & atomic consumption', () => {
  function makeRecipe(db) {
    const svc = new RecipeService(db);
    svc.upsertRecipe(1, {
      name: 'Chi Crispy',
      ingredients: [
        { inventory_item_id: 1, quantity: 30, unit: 'GM' },   // 30 GM flour
        { inventory_item_id: 2, quantity: 25, unit: 'ML' },   // 25 ML soya
      ],
    });
    return svc;
  }

  test('upsertRecipe stores relational ingredients', () => {
    const db = freshDb();
    makeRecipe(db);
    const r = new RecipeService(db).getRecipeForMenuItem(1);
    expect(r.ingredients).toHaveLength(2);
    expect(r.ingredients[0].item_name).toBe('Flour');
  });

  test('theoreticalConsumption converts to consumption unit', () => {
    const db = freshDb();
    makeRecipe(db);
    const t = new RecipeService(db).theoreticalConsumption(1, 2);
    const flour = t.ingredients.find(i => i.inventory_item_id === 1);
    expect(flour.required_qty).toBe(60); // 30 GM × 2 servings
    expect(flour.stock_unit).toBe('GM');
  });

  test('checkAvailability reports shortfalls', () => {
    const db = freshDb();
    const svc = makeRecipe(db);
    expect(svc.checkAvailability(1, 50).ok).toBe(true); // 1500 GM + 1250 ML — both in stock
    const short = svc.checkAvailability(1, 200); // 6000 GM needed > 5000
    expect(short.ok).toBe(false);
    expect(short.shortfalls[0].name).toBe('Flour');
  });

  test('preparableQuantity = floor(min available/required)', () => {
    const db = freshDb();
    makeRecipe(db);
    // flour: 5000/30 = 166, soya: 2000/25 = 80 → min 80
    expect(new RecipeService(db).preparableQuantity(1)).toBe(80);
  });

  test('consumeForMenuItem deducts stock atomically + creates movements', () => {
    const db = freshDb();
    const svc = makeRecipe(db);
    const r = svc.consumeForMenuItem(1, 2, { referenceType: 'recipe', referenceId: 99 });
    expect(r.success).toBe(true);
    expect(r.movements).toHaveLength(2);
    expect(Number(one(db, 'SELECT store_stock FROM inventory_items WHERE id=1').store_stock)).toBe(5000 - 60);
    expect(Number(one(db, 'SELECT store_stock FROM inventory_items WHERE id=2').store_stock)).toBe(2000 - 50);
    const mv = all(db, "SELECT * FROM stock_movements WHERE reference_type='recipe'");
    expect(mv.length).toBe(2);
  });

  test('consumeForMenuItem rolls back fully on insufficient stock', () => {
    const db = freshDb();
    const svc = makeRecipe(db);
    // Drain soya to below requirement so the 2nd ingredient fails.
    db.run('UPDATE inventory_items SET store_stock = 10 WHERE id = 2');
    expect(() => svc.consumeForMenuItem(1, 2)).toThrow(/Insufficient stock/);
    // Flour must NOT have been deducted — atomic rollback.
    expect(Number(one(db, 'SELECT store_stock FROM inventory_items WHERE id=1').store_stock)).toBe(5000);
    expect(all(db, "SELECT * FROM stock_movements WHERE reference_type='recipe'").length).toBe(0);
  });

  test('throws when no recipe exists', () => {
    const db = freshDb();
    expect(() => new RecipeService(db).consumeForMenuItem(2, 1)).toThrow(/No active recipe/);
  });
});

// ---------- Customers ----------
describe('Customers — picker records', () => {
  test('customers table stores permit fields', () => {
    const db = freshDb();
    db.run("INSERT INTO customers (name, phone, permit_holder, permit_number) VALUES ('Raj', '9112345678', 1, 'P-123')");
    const c = one(db, "SELECT * FROM customers WHERE name='Raj'");
    expect(Number(c.permit_holder)).toBe(1);
    expect(c.permit_number).toBe('P-123');
  });
  test('orders.customer_id links to customers', () => {
    const db = freshDb();
    db.run("INSERT INTO customers (id, name) VALUES (5, 'Regular')");
    db.run("INSERT INTO tables (id, table_number, floor_name, status) VALUES (1, 'T1', 'G', 'available')");
    db.run("INSERT INTO orders (id, table_id, status, customer_id) VALUES (9, 1, 'open', 5)");
    const o = one(db, 'SELECT customer_id FROM orders WHERE id=9');
    expect(Number(o.customer_id)).toBe(5);
  });
});

// ---------- Historical bill preservation ----------
describe('Historical bill preservation', () => {
  test('menu/recipe import does not touch existing bills or bill_items', () => {
    const db = freshDb();
    db.run("INSERT INTO tables (id, table_number, floor_name, status) VALUES (1, 'T1', 'G', 'available')");
    db.run("INSERT INTO orders (id, table_id, status) VALUES (1, 1, 'billed')");
    db.run("INSERT INTO order_items (id, order_id, menu_item_id, item_name, quantity, unit_price) VALUES (1, 1, 1, 'Old Item', 2, 250)");
    db.run("INSERT INTO bills (id, order_id, bill_number, grand_total) VALUES (1, 1, 'B-1', 500)");
    db.run("INSERT INTO bill_items (bill_id, order_item_id, item_name_snapshot, quantity, unit_price, line_total) VALUES (1, 1, 'Old Item', 2, 250, 500)");
    const before = all(db, 'SELECT * FROM bill_items');
    // Simulate a menu import: create a new menu item + recipe (what commitRecipes does).
    db.run("INSERT INTO menu_items (name, price, is_available, import_source) VALUES ('New Item', 0, 1, 'recipe_import')");
    const newId = one(db, 'SELECT last_insert_rowid() as id').id;
    new RecipeService(db).upsertRecipe(newId, { name: 'New Item', ingredients: [{ inventory_item_id: 1, quantity: 10, unit: 'GM' }] });
    const after = all(db, 'SELECT * FROM bill_items');
    expect(after).toEqual(before); // immutable
    expect(one(db, 'SELECT grand_total FROM bills WHERE id=1').grand_total).toBe(500);
  });
});
