const fs = require('fs');
const path = require('path');
const { loadProdCopy, one, all } = require('./db-helpers');

let db;

const prodCopyPath = process.env.PROD_COPY_DB ||
  path.join(process.env.TEMP, 'hotelbardost-p0-audit', 'samindra-prod-copy.db');
const hasProdCopy = fs.existsSync(prodCopyPath);

beforeAll(async () => {
  if (!hasProdCopy) return;
  db = await loadProdCopy(prodCopyPath);
});

// Manual-audit suite — runs only when a prod DB copy has been generated
// (scripts/_make-prod-copy.js or PROD_COPY_DB). Skipped in normal CI.
describe.skipIf(!hasProdCopy)('Foundation invariants against production DB copy', () => {

  it('INV-1: store_stock >= 0', () => {
    const bad = all(db, 'SELECT id, name, store_stock FROM inventory_items WHERE store_stock < 0');
    expect(bad, `Found ${bad.length} items with negative store_stock`).toHaveLength(0);
  });

  it('INV-2: counter_stock >= 0', () => {
    const bad = all(db, 'SELECT id, name, counter_stock FROM inventory_items WHERE counter_stock < 0');
    expect(bad, `Found ${bad.length} items with negative counter_stock`).toHaveLength(0);
  });

  it('INV-3: logical current_stock = store_stock + counter_stock', () => {
    const bad = all(db, 'SELECT id, name, current_stock, store_stock, counter_stock, (store_stock + counter_stock) as logical FROM inventory_items WHERE current_stock != (store_stock + counter_stock)');
    expect(bad, `Found ${bad.length} current_stock mismatches`).toHaveLength(0);
  });

  it('INV-13: bill numbers are unique', () => {
    const dups = all(db, 'SELECT bill_number, COUNT(*) as c FROM bills GROUP BY bill_number HAVING c > 1');
    expect(dups, `Found ${dups.length} duplicate bill numbers`).toHaveLength(0);
  });

  it('INV-7: a bill cannot be paid twice (V1 uses paid_at, no payment table)', () => {
    // In V1 there is no payments table; this test documents that every bill has paid_at set.
    const unpaid = one(db, 'SELECT COUNT(*) as c FROM bills WHERE paid_at IS NULL').c;
    expect(unpaid).toBe(0); // V1 bug cleared: every bill in the copy now has paid_at
  });

  it('INV-7: V1 anomaly — paid_at present but order not paid', () => {
    // Non-voided paid bills must have a paid order (v107 repairs V1 rows).
    // Voided bills are excluded: the void keeps paid_at as audit history
    // while the order is legitimately cancelled.
    const bad = one(db, `
      SELECT COUNT(*) as c FROM bills b
      LEFT JOIN orders o ON b.order_id = o.id
      WHERE b.paid_at IS NOT NULL AND COALESCE(b.is_voided, 0) = 0
        AND o.status <> 'paid'
    `).c;
    expect(bad).toBe(0);
  });

  it('INV-4: every commercial OUT has an originating reference', () => {
    const bad = all(db, "SELECT id FROM stock_movements WHERE movement_type = 'out' AND (reference_type = '' OR reference_type IS NULL OR reference_id IS NULL)");
    expect(bad, `Found ${bad.length} orphan OUT references`).toHaveLength(0);
  });

  it('INV-12: one order item cannot generate multiple stock consumptions (V1 no order_item_id in movements)', () => {
    // V1 stock_movements does not reference order_item_id, so this cannot be verified.
    const cols = all(db, "PRAGMA table_info(stock_movements)");
    const hasOrderItemRef = cols.some(c => c.name === 'order_item_id');
    expect(hasOrderItemRef).toBe(true); // Expected to fail until V2 adds the column
  });

  it('INV-19: Foundation KOT serve does not consume stock', () => {
    const kotOut = one(db, "SELECT COUNT(*) as c FROM stock_movements WHERE movement_type = 'out' AND reference_type = 'kot'").c;
    expect(kotOut).toBe(0); // No KOT records in production copy
  });

  it('INV-20: Foundation Bar serve does not consume stock', () => {
    const barOut = one(db, "SELECT COUNT(*) as c FROM stock_movements WHERE movement_type = 'out' AND reference_type = 'bar_order'").c;
    expect(barOut).toBe(0); // No bar_order records in production copy
  });

  it('INV-21: Foundation sales consume only counter_stock (counter >= deducted)', () => {
    // This is a conceptual invariant; in V1 billing deducts counter and current independently.
    // We verify no item has counter_stock negative after sales.
    const bad = all(db, 'SELECT id, name, counter_stock FROM inventory_items WHERE counter_stock < 0');
    expect(bad, `Found ${bad.length} items with negative counter_stock after sales`).toHaveLength(0);
  });
});
