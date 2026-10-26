// tests/subbrand-resolver.test.js
// Liquor sub-brand consolidation — resolver contract:
//   1. A plain SKU resolves to itself (resolver is a pass-through).
//   2. A peg sale on a parent-brand shell drains the first child, ordered
//      by pour_priority then id, whose counter_stock covers the needed
//      fraction (qty × peg_ml / bottle_ml).
//   3. Never splits — when no child covers, the highest-priority child
//      takes the draw and may go negative (same as allowNegative items);
//      returning null silently overstated stock vs the shelf.
//   4. Sealed rows on a shell get no menu link upstream; if one slips
//      through, quantity=1 whole bottle must still resolve on a child.

const { getSql, one } = require('./db-helpers');
const { BillingTransactionService } = require('../services/commercial/BillingTransactionService');

describe('Sub-brand peg resolver (_resolvePegSource)', () => {
  let db, svc;

  beforeAll(async () => {
    const SQL = await getSql();
    db = new SQL.Database();
    db.run(`CREATE TABLE inventory_items (
      id INTEGER PRIMARY KEY,
      name TEXT,
      is_liquor INTEGER NOT NULL DEFAULT 1,
      bottle_size_ml INTEGER,
      counter_stock REAL NOT NULL DEFAULT 0,
      is_parent_brand INTEGER NOT NULL DEFAULT 0,
      parent_item_id INTEGER DEFAULT NULL,
      pour_priority INTEGER DEFAULT NULL
    )`);
    db.run('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
    svc = new BillingTransactionService(db);
  });

  const ins = (id, row) => db.run(
    `INSERT INTO inventory_items
      (id, name, bottle_size_ml, counter_stock, is_parent_brand, parent_item_id, pour_priority)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, row.name, row.size ?? 750, row.stock ?? 0, row.shell ? 1 : 0, row.parent ?? null, row.prio ?? null]
  );
  const inv = (id) => one(db, 'SELECT * FROM inventory_items WHERE id = ?', [id]);

  beforeEach(() => {
    db.run('DELETE FROM inventory_items');
    ins(1, { name: 'Royal Stag 750ml', size: 750, stock: 10 });                       // standalone SKU
    ins(10, { name: 'Blenders Pride', size: 750, shell: true });                    // shell
    ins(11, { name: 'BP Regular 750', size: 750, stock: 3, parent: 10, prio: 2 });  // children
    ins(12, { name: 'BP Reserve 750', size: 750, stock: 5, parent: 10, prio: 1 });
    ins(20, { name: 'Empty Brand', size: 750, shell: true });                       // shell, no children
  });

  test('plain SKU resolves to itself regardless of sale shape', () => {
    expect(svc._resolvePegSource(inv(1), 2, 60, 750)).toBe(1);
    expect(svc._resolvePegSource(inv(1), 1, null, 750)).toBe(1);
    expect(svc._resolvePegSource(null, 1, 60, 750)).toBeNull();
  });

  test('shell resolves to lowest pour_priority child that covers the pour', () => {
    // 2 × 60ml of a 750ml bottle = 0.16 btl — both children cover; prio 1 wins.
    expect(svc._resolvePegSource(inv(10), 2, 60, 750)).toBe(12);
  });

  test('skips a child that cannot cover — next in order wins', () => {
    db.run('UPDATE inventory_items SET counter_stock = 0 WHERE id = 12');
    expect(svc._resolvePegSource(inv(10), 2, 60, 750)).toBe(11);
  });

  test('id breaks the tie when pour_priority is equal/NULL', () => {
    db.run('UPDATE inventory_items SET pour_priority = NULL WHERE id IN (11,12)');
    expect(svc._resolvePegSource(inv(10), 2, 60, 750)).toBe(11);
  });

  test('no child can cover → highest-priority child takes the draw (may go negative)', () => {
    db.run('UPDATE inventory_items SET counter_stock = 0.1 WHERE parent_item_id = 10');
    // Need 0.16 btl; 0.1 < 0.16 on every child → first in pour order (12,
    // prio 1) still takes it — null would silently overstate stock.
    expect(svc._resolvePegSource(inv(10), 2, 60, 750)).toBe(12);
  });

  test('shell with no children → null', () => {
    expect(svc._resolvePegSource(inv(20), 1, 60, 750)).toBeNull();
  });

  test('whole-bottle fallback treats quantity as bottles when peg is absent', () => {
    // peg null/zero → needed = quantity bottles; child with counter >= 1.
    db.run('UPDATE inventory_items SET counter_stock = 0.5 WHERE id = 11');
    db.run('UPDATE inventory_items SET counter_stock = 2, pour_priority = 3 WHERE id = 12');
    expect(svc._resolvePegSource(inv(10), 1, null, 750)).toBe(12);
  });

  test('a pour larger than every single child still draws one child (no split)', () => {
    db.run('UPDATE inventory_items SET counter_stock = 0.2 WHERE parent_item_id = 10');
    // 4 × 60ml = 240ml = 0.32 btl — combined children hold 0.4 but EACH has
    // 0.2 → no split-line; the whole draw lands on the first child (12).
    expect(svc._resolvePegSource(inv(10), 4, 60, 750)).toBe(12);
  });
});
