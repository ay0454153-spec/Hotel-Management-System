// tests/menu-price-import.test.js
// Client menu price import — matching, validation, transactional apply, and
// non-destructive guarantees. Uses in-memory sql.js DBs; never touches prod.

const initSqlJs = require('sql.js');
const { preview, apply, validatePrice, norm } = require('../scripts/menu-price-import');

let SQL;
beforeAll(async () => { SQL = await initSqlJs(); });

function makeDb() {
  const db = new SQL.Database();
  db.run(`CREATE TABLE categories (id INTEGER PRIMARY KEY, name TEXT)`);
  db.run(`CREATE TABLE menu_items (
    id INTEGER PRIMARY KEY, category_id INTEGER, name TEXT, price REAL,
    is_available INTEGER DEFAULT 1, inventory_item_id INTEGER, peg_size_ml INTEGER)`);
  db.run(`CREATE TABLE recipes (id INTEGER PRIMARY KEY, menu_item_id INTEGER)`);
  db.run(`CREATE TABLE recipe_ingredients (id INTEGER PRIMARY KEY, recipe_id INTEGER, qty REAL)`);
  db.run(`CREATE TABLE inventory_items (id INTEGER PRIMARY KEY, name TEXT, current_stock REAL)`);
  db.run(`CREATE TABLE bills (id INTEGER PRIMARY KEY, grand_total REAL)`);
  return db;
}
const all = (db, q, p = []) => { const s = db.prepare(q); s.bind(p); const o = []; while (s.step()) o.push(s.getAsObject()); s.free(); return o; };
const one = (db, q, p = []) => all(db, q, p)[0];

function seed(db) {
  db.run(`INSERT INTO categories (id,name) VALUES (1,'Starters'),(2,'Main Course'),(3,'Liquor')`);
  db.run(`INSERT INTO menu_items (id,category_id,name,price,inventory_item_id) VALUES
    (10,1,'Masala Papad',0,NULL),
    (11,2,'Dal Fry',0,NULL),
    (12,2,'Chicken Handi Full',600,NULL),
    (13,3,'Royal Stag 90ml',250,501)`);
  db.run(`INSERT INTO recipes (id,menu_item_id) VALUES (100,11)`);
  db.run(`INSERT INTO recipe_ingredients (id,recipe_id,qty) VALUES (1000,100,2)`);
  db.run(`INSERT INTO inventory_items (id,name,current_stock) VALUES (501,'Royal Stag',40)`);
  db.run(`INSERT INTO bills (id,grand_total) VALUES (900,500)`);
}
const menuRows = (db) => all(db, `SELECT m.id,m.name,m.price,m.category_id,c.name as category_name
  FROM menu_items m LEFT JOIN categories c ON m.category_id=c.id`);

describe('Menu price import', () => {
  it('exact Category+Item match → UPDATE_PRICE', () => {
    const db = makeDb(); seed(db);
    const { rows } = preview([{ category: 'Main Course', item: 'Dal Fry', price: 110 }], menuRows(db));
    expect(rows[0].action).toBe('UPDATE_PRICE');
    expect(rows[0].dbItemId).toBe(11);
    db.close();
  });
  it('case/whitespace normalization still matches', () => {
    const db = makeDb(); seed(db);
    const { rows } = preview([{ category: '  main   course ', item: '  DAL   FRY', price: 110 }], menuRows(db));
    expect(rows[0].action).toBe('UPDATE_PRICE');
    db.close();
  });
  it('no automatic fuzzy match (near-name is UNMATCHED)', () => {
    const db = makeDb(); seed(db);
    const { rows } = preview([{ category: 'Main Course', item: 'Dal Fryy', price: 110 }], menuRows(db));
    expect(rows[0].action).toBe('UNMATCHED');
    db.close();
  });
  it('unmatched row is not inserted', () => {
    const db = makeDb(); seed(db);
    const before = one(db, 'SELECT COUNT(*) c FROM menu_items').c;
    const { rows } = preview([{ category: 'Main Course', item: 'Brand New Dish', price: 200 }], menuRows(db));
    apply(db, rows);
    expect(one(db, 'SELECT COUNT(*) c FROM menu_items').c).toBe(before);
    db.close();
  });
  it('ambiguous row is not updated', () => {
    const db = makeDb(); seed(db);
    db.run(`INSERT INTO menu_items (id,category_id,name,price) VALUES (14,2,'Dal Fry',0)`); // dup cat+item
    const { rows } = preview([{ category: 'Main Course', item: 'Dal Fry', price: 110 }], menuRows(db));
    expect(rows[0].action).toBe('AMBIGUOUS');
    apply(db, rows);
    expect(one(db, 'SELECT price FROM menu_items WHERE id=11').price).toBe(0);
    expect(one(db, 'SELECT price FROM menu_items WHERE id=14').price).toBe(0);
    db.close();
  });
  it('category mismatch is not updated', () => {
    const db = makeDb(); seed(db);
    const { rows } = preview([{ category: 'Starters', item: 'Dal Fry', price: 110 }], menuRows(db)); // Dal Fry is Main Course
    expect(rows[0].action).toBe('CATEGORY_MISMATCH');
    apply(db, rows);
    expect(one(db, 'SELECT price FROM menu_items WHERE id=11').price).toBe(0);
    db.close();
  });
  it('invalid price is rejected', () => {
    expect(validatePrice('').ok).toBe(false);
    expect(validatePrice('abc').ok).toBe(false);
    expect(validatePrice('-50').ok).toBe(false);
    expect(validatePrice('0').ok).toBe(false);
    expect(validatePrice('10.999').ok).toBe(false);
    expect(validatePrice('150').ok).toBe(true);
    expect(validatePrice('150.50').ok).toBe(true);
  });
  it('exact existing price is idempotent (ALREADY_SAME)', () => {
    const db = makeDb(); seed(db);
    const { rows } = preview([{ category: 'Main Course', item: 'Chicken Handi Full', price: 600 }], menuRows(db));
    expect(rows[0].action).toBe('ALREADY_SAME');
    db.close();
  });
  it('changed price updates correctly and only price', () => {
    const db = makeDb(); seed(db);
    const { rows } = preview([{ category: 'Main Course', item: 'Dal Fry', price: 110 }], menuRows(db));
    apply(db, rows);
    const r = one(db, 'SELECT * FROM menu_items WHERE id=11');
    expect(r.price).toBe(110);
    expect(r.name).toBe('Dal Fry');
    expect(r.category_id).toBe(2);
    db.close();
  });
  it('running import twice produces no duplicate/extra changes', () => {
    const db = makeDb(); seed(db);
    const client = [{ category: 'Main Course', item: 'Dal Fry', price: 110 }];
    apply(db, preview(client, menuRows(db)).rows);
    const second = preview(client, menuRows(db));
    expect(second.rows[0].action).toBe('ALREADY_SAME');
    apply(db, second.rows);
    expect(one(db, 'SELECT COUNT(*) c FROM menu_items').c).toBe(4);
    expect(one(db, 'SELECT price FROM menu_items WHERE id=11').price).toBe(110);
    db.close();
  });
  it('recipe + inventory + historical bills unchanged after apply', () => {
    const db = makeDb(); seed(db);
    const { rows } = preview([{ category: 'Main Course', item: 'Dal Fry', price: 110 }], menuRows(db));
    apply(db, rows);
    expect(one(db, 'SELECT COUNT(*) c FROM recipes').c).toBe(1);
    expect(one(db, 'SELECT COUNT(*) c FROM recipe_ingredients').c).toBe(1);
    expect(one(db, 'SELECT current_stock FROM inventory_items WHERE id=501').current_stock).toBe(40);
    expect(one(db, 'SELECT grand_total FROM bills WHERE id=900').grand_total).toBe(500);
    db.close();
  });
  it('transaction rolls back on error (all-or-nothing)', () => {
    const db = makeDb(); seed(db);
    const rows = preview([
      { category: 'Main Course', item: 'Dal Fry', price: 110 },
      { category: 'Starters', item: 'Masala Papad', price: 40 }
    ], menuRows(db)).rows;
    // Force a failure inside the transaction by making the UPDATE prepare throw.
    const origPrepare = db.prepare.bind(db);
    db.prepare = (q) => { if (q.includes('UPDATE menu_items')) throw new Error('boom'); return origPrepare(q); };
    expect(() => apply(db, rows)).toThrow();
    db.prepare = origPrepare;
    // Nothing committed.
    expect(one(db, 'SELECT price FROM menu_items WHERE id=11').price).toBe(0);
    expect(one(db, 'SELECT price FROM menu_items WHERE id=10').price).toBe(0);
    db.close();
  });
  it('client source price exactly equals persisted price', () => {
    const db = makeDb(); seed(db);
    const { rows } = preview([{ category: 'Main Course', item: 'Dal Fry', price: 117.5 }], menuRows(db));
    apply(db, rows);
    expect(one(db, 'SELECT price FROM menu_items WHERE id=11').price).toBe(117.5);
    db.close();
  });
  it('norm collapses whitespace + lowercases', () => {
    expect(norm('  A  B ')).toBe('a b');
    expect(norm(null)).toBe('');
  });
});
