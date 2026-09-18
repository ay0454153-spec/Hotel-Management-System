// tests/menu-import.test.js — client menu import + price seed.
// In-memory sql.js DBs mirroring the live schema; never touches production.
const initSqlJs = require('sql.js');
const { buildPlan, applyPlan, verify, dbAll } = require('../scripts/menu-import');
const { canon, norm } = require('../scripts/menu-reconcile-shared');

let SQL;
beforeAll(async () => { SQL = await initSqlJs(); });

function makeDb() {
  const db = new SQL.Database();
  db.run(`CREATE TABLE categories (id INTEGER PRIMARY KEY, name TEXT NOT NULL, icon TEXT DEFAULT '🍽️', sort_order INTEGER DEFAULT 0, created_at TEXT)`);
  db.run(`CREATE TABLE menu_items (id INTEGER PRIMARY KEY, category_id INTEGER, name TEXT NOT NULL, description TEXT DEFAULT '', price REAL NOT NULL DEFAULT 0, is_available INTEGER NOT NULL DEFAULT 1, inventory_item_id INTEGER, peg_size_ml INTEGER, barcode TEXT, created_at TEXT, category TEXT, is_liquor INTEGER DEFAULT 0)`);
  db.run(`CREATE TABLE order_items (id INTEGER PRIMARY KEY, order_id INTEGER, menu_item_id INTEGER, item_name TEXT, quantity INTEGER, unit_price REAL)`);
  db.run(`CREATE TABLE bills (id INTEGER PRIMARY KEY, grand_total REAL)`);
  db.run(`CREATE TABLE inventory_items (id INTEGER PRIMARY KEY, name TEXT, current_stock REAL)`);
  db.run(`CREATE TABLE stock_movements (id INTEGER PRIMARY KEY, inventory_item_id INTEGER, qty REAL)`);
  return db;
}
const one = (db, q, p = []) => dbAll(db, q, p)[0];
const cats = (db) => dbAll(db, 'SELECT * FROM categories');
const items = (db) => dbAll(db, 'SELECT m.*, c.name cat_name FROM menu_items m LEFT JOIN categories c ON m.category_id=c.id');

function seed(db) {
  db.run(`INSERT INTO categories (id,name,icon,sort_order) VALUES (1,'Starters','🍢',1),(2,'Main Course','🍛',2),(3,'Liquor','🥃',3)`);
  db.run(`INSERT INTO menu_items (id,category_id,name,price,is_liquor,inventory_item_id,peg_size_ml) VALUES
    (12,2,'Dal Fry',120,0,NULL,NULL),
    (14,2,'Kaju Kari',180,0,NULL,NULL),
    (20,3,'Royal Stag 90ml',250,1,1,90)`);
  db.run(`INSERT INTO order_items (id,order_id,menu_item_id,item_name,quantity,unit_price) VALUES (1,100,12,'Dal Fry',2,120)`);
  db.run(`INSERT INTO bills (id,grand_total) VALUES (900,500)`);
  db.run(`INSERT INTO inventory_items (id,name,current_stock) VALUES (1,'Royal Stag',40)`);
  db.run(`INSERT INTO stock_movements (id,inventory_item_id,qty) VALUES (1,1,-2)`);
}

describe('Client menu import', () => {
  it('creates a new category when none exists', () => {
    const db = makeDb(); seed(db);
    const plan = buildPlan([{ category: 'VEG BHAJI', item: 'Dal Fry', price: 110 }], items(db), cats(db));
    expect(plan.rows[0].catAction).toBe('CREATE_CATEGORY');
    applyPlan(db, plan, cats(db));
    expect(one(db, "SELECT id FROM categories WHERE name='VEG BHAJI'")).toBeTruthy();
    db.close();
  });
  it('reuses an existing category (normalized)', () => {
    const db = makeDb(); seed(db);
    const plan = buildPlan([{ category: '  main   course ', item: 'New Dish', price: 50 }], items(db), cats(db));
    expect(plan.rows[0].catAction).toBe('REUSE_CATEGORY');
    expect(plan.rows[0].catId).toBe(2);
    db.close();
  });
  it('category normalization is case/whitespace-insensitive', () => {
    expect(norm('  Veg  Bhaji ')).toBe('veg bhaji');
    const db = makeDb(); seed(db);
    const plan = buildPlan([{ category: 'STARTERS', item: 'X', price: 10 }], items(db), cats(db));
    expect(plan.rows[0].catAction).toBe('REUSE_CATEGORY'); // STARTERS -> Starters
    db.close();
  });
  it('creates a new menu item with client price + defaults', () => {
    const db = makeDb(); seed(db);
    const plan = buildPlan([{ category: 'VEG BHAJI', item: 'Paneer Kofta', price: 180 }], items(db), cats(db));
    applyPlan(db, plan, cats(db));
    const r = one(db, "SELECT * FROM menu_items WHERE name='Paneer Kofta'");
    expect(r.price).toBe(180);
    expect(r.is_available).toBe(1);
    expect(r.description).toBe('');
    expect(r.inventory_item_id).toBeNull();
    expect(one(db, "SELECT name FROM categories WHERE id=" + r.category_id).name).toBe('VEG BHAJI');
    db.close();
  });
  it('reuses an existing item on exact item+category match', () => {
    const db = makeDb(); seed(db);
    const plan = buildPlan([{ category: 'Main Course', item: 'Dal Fry', price: 120 }], items(db), cats(db));
    expect(plan.rows[0].itemAction).toBe('NO_CHANGE');
    applyPlan(db, plan, cats(db));
    expect(one(db, 'SELECT COUNT(*) c FROM menu_items').c).toBe(3); // no new item
    db.close();
  });
  it('seeds the exact client price', () => {
    const db = makeDb(); seed(db);
    const plan = buildPlan([{ category: 'VEG BHAJI', item: 'Dal Fry', price: 117.5 }], items(db), cats(db));
    applyPlan(db, plan, cats(db));
    expect(one(db, 'SELECT price FROM menu_items WHERE id=12').price).toBe(117.5);
    db.close();
  });
  it('recategorizes a same-identity food item to the client category', () => {
    const db = makeDb(); seed(db);
    const plan = buildPlan([{ category: 'VEG BHAJI', item: 'Dal Fry', price: 110 }], items(db), cats(db));
    expect(plan.rows[0].itemAction).toBe('RECATEGORIZE');
    applyPlan(db, plan, cats(db));
    const r = one(db, 'SELECT m.*, c.name cat FROM menu_items m JOIN categories c ON m.category_id=c.id WHERE m.id=12');
    expect(r.cat).toBe('VEG BHAJI');
    expect(r.price).toBe(110);
    expect(r.name).toBe('Dal Fry'); // name preserved
    db.close();
  });
  it('collapses duplicate client rows with same price', () => {
    const db = makeDb(); seed(db);
    const plan = buildPlan([
      { category: 'VEG BHAJI', item: 'Dal Fry', price: 110 },
      { category: 'VEG BHAJI', item: 'Dal Fry', price: 110 },
    ], items(db), cats(db));
    expect(plan.rows[1].itemAction).toBe('DUP_COLLAPSED');
    db.close();
  });
  it('blocks conflicting duplicate prices (PRICE_CONFLICT)', () => {
    const db = makeDb(); seed(db);
    const plan = buildPlan([
      { category: 'VEG BHAJI', item: 'Dal Fry', price: 110 },
      { category: 'VEG BHAJI', item: 'Dal Fry', price: 130 },
    ], items(db), cats(db));
    expect(plan.rows[1].itemAction).toBe('PRICE_CONFLICT');
    expect(plan.conflicts.length).toBe(1);
    db.close();
  });
  it('never touches a liquor/inventory-linked item (REVIEW)', () => {
    const db = makeDb(); seed(db);
    // client row whose canon matches the liquor item "Royal Stag 90ml"
    const plan = buildPlan([{ category: 'WHISKY', item: 'Royal Stag 90ml', price: 999 }], items(db), cats(db));
    expect(plan.rows[0].itemAction).toBe('REVIEW');
    applyPlan(db, plan, cats(db));
    expect(one(db, 'SELECT price FROM menu_items WHERE id=20').price).toBe(250); // untouched
    db.close();
  });
  it('is idempotent — second import creates nothing new', () => {
    const db = makeDb(); seed(db);
    const client = [{ category: 'VEG BHAJI', item: 'Dal Fry', price: 110 }, { category: 'VEG BHAJI', item: 'New Dish', price: 200 }];
    applyPlan(db, buildPlan(client, items(db), cats(db)), cats(db));
    const c1 = one(db, 'SELECT COUNT(*) c FROM categories').c;
    const m1 = one(db, 'SELECT COUNT(*) c FROM menu_items').c;
    const plan2 = buildPlan(client, items(db), cats(db));
    applyPlan(db, plan2, cats(db));
    expect(one(db, 'SELECT COUNT(*) c FROM categories').c).toBe(c1);
    expect(one(db, 'SELECT COUNT(*) c FROM menu_items').c).toBe(m1);
    // second run: Dal Fry now exact-matches VEG BHAJI -> NO_CHANGE
    expect(plan2.rows[0].itemAction).toBe('NO_CHANGE');
    db.close();
  });
  it('rolls back the whole transaction on error', () => {
    const db = makeDb(); seed(db);
    const plan = buildPlan([{ category: 'VEG BHAJI', item: 'New Dish', price: 100 }], items(db), cats(db));
    const orig = db.prepare.bind(db);
    db.prepare = (q) => { if (q.includes('INSERT INTO menu_items')) throw new Error('boom'); return orig(q); };
    expect(() => applyPlan(db, plan, cats(db))).toThrow();
    db.prepare = orig;
    expect(one(db, "SELECT COUNT(*) c FROM categories WHERE name='VEG BHAJI'").c).toBe(0); // category rolled back too
    expect(one(db, "SELECT COUNT(*) c FROM menu_items WHERE name='New Dish'").c).toBe(0);
    db.close();
  });
  it('preserves historical bills + order_items snapshots', () => {
    const db = makeDb(); seed(db);
    applyPlan(db, buildPlan([{ category: 'VEG BHAJI', item: 'Dal Fry', price: 110 }], items(db), cats(db)), cats(db));
    expect(one(db, 'SELECT grand_total FROM bills WHERE id=900').grand_total).toBe(500);
    const oi = one(db, 'SELECT * FROM order_items WHERE id=1');
    expect(oi.item_name).toBe('Dal Fry');
    expect(oi.unit_price).toBe(120); // historical price snapshot unchanged
    db.close();
  });
  it('does not touch inventory or stock movements', () => {
    const db = makeDb(); seed(db);
    applyPlan(db, buildPlan([{ category: 'VEG BHAJI', item: 'New Dish', price: 100 }], items(db), cats(db)), cats(db));
    expect(one(db, 'SELECT current_stock FROM inventory_items WHERE id=1').current_stock).toBe(40);
    expect(one(db, 'SELECT COUNT(*) c FROM stock_movements').c).toBe(1);
    db.close();
  });
  it('same item name in two client categories stays distinct + idempotent', () => {
    const db = makeDb(); seed(db);
    const client = [
      { category: 'SPECIAL NON VEG', item: 'Chicken Masala', price: 150 },
      { category: 'NON VEG STARTER', item: 'Chicken Masala', price: 150 },
    ];
    applyPlan(db, buildPlan(client, items(db), cats(db)), cats(db));
    // two distinct rows created under two categories
    expect(one(db, "SELECT COUNT(*) c FROM menu_items WHERE name='Chicken Masala'").c).toBe(2);
    // second run: each resolves within its own category -> NO_CHANGE, no AMBIGUOUS
    const plan2 = buildPlan(client, items(db), cats(db));
    expect(plan2.rows.every(r => r.itemAction === 'NO_CHANGE')).toBe(true);
    applyPlan(db, plan2, cats(db));
    expect(one(db, "SELECT COUNT(*) c FROM menu_items WHERE name='Chicken Masala'").c).toBe(2);
    db.close();
  });
  it('verify() confirms every source row landed correctly', () => {
    const db = makeDb(); seed(db);
    const client = [
      { category: 'VEG BHAJI', item: 'Dal Fry', price: 110 },
      { category: 'VEG BHAJI', item: 'Paneer Kofta', price: 180 },
      { category: 'VEG STARTER', item: 'Masala Papad', price: 40 },
    ];
    applyPlan(db, buildPlan(client, items(db), cats(db)), cats(db));
    const v = verify(db, client);
    expect(v.ok).toBe(3);
    expect(v.problems.length).toBe(0);
    db.close();
  });
});
