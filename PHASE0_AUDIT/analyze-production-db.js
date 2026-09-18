#!/usr/bin/env node
// Read-only forensic analysis of a COPIED production DB.
// NEVER modify the input file. NEVER call saveDb().

const fs = require('fs');
const path = require('path');

const DB_PATH = process.env.PROD_COPY_DB ||
  path.join(process.env.TEMP, 'hotelbardost-p0-audit', 'samindra-prod-copy.db');
const OUT_DIR = path.resolve(__dirname);

function one(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  stmt.step();
  const row = stmt.getAsObject();
  stmt.free();
  return row;
}

function all(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}

function scalar(db, sql, col = 'c') {
  const row = one(db, sql);
  return row && row[col];
}

async function main() {
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs({
    locateFile: file => path.join(path.dirname(require.resolve('sql.js')), file)
  });

  const db = new SQL.Database(fs.readFileSync(DB_PATH));
  db.run('PRAGMA foreign_keys = ON');

  const out = {};

  // 1. Database basics
  out.source = { file: DB_PATH, size: fs.statSync(DB_PATH).size };
  out.schemaVersion = one(db, 'SELECT MAX(version) as v FROM schema_version').v;

  // 2. Tables, row counts, indexes, FKs, triggers
  const tables = [
    'schema_version', 'users', 'categories', 'menu_items', 'tables', 'orders', 'order_items',
    'bills', 'kot_tickets', 'kot_items', 'bar_orders', 'bar_order_items',
    'inventory_items', 'stock_movements', 'suppliers', 'purchases', 'purchase_items',
    'settings', 'shifts'
  ];
  out.rowCounts = {};
  for (const t of tables) {
    out.rowCounts[t] = scalar(db, `SELECT COUNT(*) as c FROM "${t}"`);
  }

  out.tableInfo = {};
  out.indexes = {};
  out.foreignKeys = {};
  out.triggers = {};
  for (const t of tables) {
    out.tableInfo[t] = all(db, `PRAGMA table_info("${t}")`);
    out.indexes[t] = all(db, `PRAGMA index_list("${t}")`);
    out.foreignKeys[t] = all(db, `PRAGMA foreign_key_list("${t}")`);
    out.triggers[t] = all(db, `PRAGMA trigger_list`)
      .filter(tr => tr.table === t);
  }

  // 3. Inventory analysis
  out.inventory = all(db, `
    SELECT
      id, name, unit, is_liquor, bottle_size_ml,
      current_stock, store_stock, counter_stock,
      (store_stock + counter_stock) as logical_stock,
      (current_stock - (store_stock + counter_stock)) as diff,
      CASE WHEN current_stock < 0 THEN 1 ELSE 0 END as negative_current,
      CASE WHEN store_stock < 0 THEN 1 ELSE 0 END as negative_store,
      CASE WHEN counter_stock < 0 THEN 1 ELSE 0 END as negative_counter
    FROM inventory_items
    ORDER BY id
  `);

  out.inventorySummary = one(db, `
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN current_stock < 0 THEN 1 ELSE 0 END) as negative_current,
      SUM(CASE WHEN store_stock < 0 THEN 1 ELSE 0 END) as negative_store,
      SUM(CASE WHEN counter_stock < 0 THEN 1 ELSE 0 END) as negative_counter,
      SUM(CASE WHEN current_stock <> (store_stock + counter_stock) THEN 1 ELSE 0 END) as current_mismatch
    FROM inventory_items
  `);

  // 4. Stock movements
  out.stockMovementTypes = all(db, `
    SELECT
      movement_type,
      reference_type,
      COUNT(*) as count,
      ROUND(SUM(quantity), 6) as total_quantity,
      MIN(created_at) as first_at,
      MAX(created_at) as last_at
    FROM stock_movements
    GROUP BY movement_type, reference_type
    ORDER BY movement_type, reference_type
  `);

  out.liquorOutByRef = all(db, `
    SELECT
      sm.reference_type,
      COUNT(*) as count,
      ROUND(SUM(sm.quantity), 6) as total_bottles
    FROM stock_movements sm
    JOIN inventory_items inv ON sm.inventory_item_id = inv.id
    WHERE sm.movement_type = 'out' AND inv.is_liquor = 1
    GROUP BY sm.reference_type
  `);

  out.nonLiquorOutByRef = all(db, `
    SELECT
      sm.reference_type,
      COUNT(*) as count,
      ROUND(SUM(sm.quantity), 6) as total_units
    FROM stock_movements sm
    JOIN inventory_items inv ON sm.inventory_item_id = inv.id
    WHERE sm.movement_type = 'out' AND inv.is_liquor = 0
    GROUP BY sm.reference_type
  `);

  // 5. Bills
  out.billSummary = one(db, `
    SELECT
      COUNT(*) as total_bills,
      COUNT(DISTINCT bill_number) as unique_bill_numbers,
      (COUNT(*) - COUNT(DISTINCT bill_number)) as duplicate_bill_numbers,
      SUM(CASE WHEN paid_at IS NOT NULL THEN 1 ELSE 0 END) as with_paid_at
    FROM bills
  `);

  out.billsWithoutOrders = all(db, `
    SELECT b.id, b.bill_number, b.order_id
    FROM bills b
    LEFT JOIN orders o ON b.order_id = o.id
    WHERE o.id IS NULL
  `);

  out.ordersWithoutBills = all(db, `
    SELECT o.id, o.status, o.table_id
    FROM orders o
    LEFT JOIN bills b ON o.id = b.order_id
    WHERE b.id IS NULL AND o.status IN ('billed', 'paid')
  `);

  out.billOrderPaymentState = one(db, `
    SELECT
      SUM(CASE WHEN b.paid_at IS NOT NULL AND o.status = 'paid' THEN 1 ELSE 0 END) as A_paid_at_and_order_paid,
      SUM(CASE WHEN b.paid_at IS NOT NULL AND o.status <> 'paid' THEN 1 ELSE 0 END) as B_paid_at_but_order_not_paid,
      SUM(CASE WHEN b.paid_at IS NULL AND o.status = 'paid' THEN 1 ELSE 0 END) as C_no_paid_at_but_order_paid,
      SUM(CASE WHEN b.order_id IS NULL OR o.id IS NULL THEN 1 ELSE 0 END) as D_bill_without_valid_order
    FROM bills b
    LEFT JOIN orders o ON b.order_id = o.id
  `);

  out.billOrderAnomalies = all(db, `
    SELECT b.id as bill_id, b.bill_number, b.paid_at, b.order_id, o.status as order_status,
      CASE
        WHEN b.paid_at IS NOT NULL AND o.status = 'paid' THEN 'A: paid_at + order paid'
        WHEN b.paid_at IS NOT NULL AND o.status <> 'paid' THEN 'B: paid_at but order not paid'
        WHEN b.paid_at IS NULL AND o.status = 'paid' THEN 'C: no paid_at but order paid'
        WHEN o.id IS NULL THEN 'D: bill without valid order'
        ELSE 'other'
      END as category
    FROM bills b
    LEFT JOIN orders o ON b.order_id = o.id
    WHERE (
      (b.paid_at IS NOT NULL AND o.status <> 'paid')
      OR (b.paid_at IS NULL AND o.status = 'paid')
      OR o.id IS NULL
    )
    ORDER BY b.id
  `);

  out.duplicateBillNumbers = all(db, `
    SELECT bill_number, COUNT(*) as count
    FROM bills
    GROUP BY bill_number
    HAVING COUNT(*) > 1
  `);

  // 6. Purchases
  out.purchaseStatusCounts = all(db, `
    SELECT status, COUNT(*) as count, ROUND(SUM(total_amount), 2) as total
    FROM purchases
    GROUP BY status
  `);

  out.purchaseItemsByStatus = all(db, `
    SELECT p.status, COUNT(pi.id) as line_count, ROUND(SUM(pi.quantity), 2) as qty
    FROM purchases p
    LEFT JOIN purchase_items pi ON p.id = pi.purchase_id
    GROUP BY p.status
  `);

  // 7. Orphans
  out.orphanOrderItems = one(db, `
    SELECT COUNT(*) as c FROM order_items oi
    LEFT JOIN orders o ON oi.order_id = o.id
    WHERE o.id IS NULL
  `).c;

  out.orphanBills = one(db, `
    SELECT COUNT(*) as c FROM bills b
    LEFT JOIN orders o ON b.order_id = o.id
    WHERE b.order_id IS NOT NULL AND o.id IS NULL
  `).c;

  out.orphanStockMovementsInventory = one(db, `
    SELECT COUNT(*) as c FROM stock_movements sm
    LEFT JOIN inventory_items i ON sm.inventory_item_id = i.id
    WHERE sm.inventory_item_id IS NOT NULL AND i.id IS NULL
  `).c;

  out.orphanBillReferences = one(db, `
    SELECT COUNT(*) as c FROM stock_movements sm
    LEFT JOIN bills b ON sm.reference_id = b.id
    WHERE sm.reference_type = 'bill' AND b.id IS NULL
  `).c;

  out.orphanBarOrderReferences = one(db, `
    SELECT COUNT(*) as c FROM stock_movements sm
    LEFT JOIN bar_orders bo ON sm.reference_id = bo.id
    WHERE sm.reference_type = 'bar_order' AND bo.id IS NULL
  `).c;

  out.orphanKotReferences = one(db, `
    SELECT COUNT(*) as c FROM stock_movements sm
    LEFT JOIN kot_tickets kt ON sm.reference_id = kt.id
    WHERE sm.reference_type = 'kot' AND kt.id IS NULL
  `).c;

  out.orphanPurchaseReferences = one(db, `
    SELECT COUNT(*) as c FROM stock_movements sm
    LEFT JOIN purchases p ON sm.reference_id = p.id
    WHERE sm.reference_type = 'purchase' AND p.id IS NULL
  `).c;

  out.orphanPurchaseItems = one(db, `
    SELECT COUNT(*) as c FROM purchase_items pi
    LEFT JOIN purchases p ON pi.purchase_id = p.id
    WHERE p.id IS NULL
  `).c;

  out.orphanKotItems = one(db, `
    SELECT COUNT(*) as c FROM kot_items ki
    LEFT JOIN kot_tickets kt ON ki.kot_id = kt.id
    WHERE kt.id IS NULL
  `).c;

  out.orphanBarItems = one(db, `
    SELECT COUNT(*) as c FROM bar_order_items bi
    LEFT JOIN bar_orders bo ON bi.bar_order_id = bo.id
    WHERE bo.id IS NULL
  `).c;

  out.orphanMenuInventory = one(db, `
    SELECT COUNT(*) as c FROM menu_items mi
    LEFT JOIN inventory_items i ON mi.inventory_item_id = i.id
    WHERE mi.inventory_item_id IS NOT NULL AND i.id IS NULL
  `).c;

  out.orphanMenuCategories = one(db, `
    SELECT COUNT(*) as c FROM menu_items mi
    LEFT JOIN categories c ON mi.category_id = c.id
    WHERE mi.category_id IS NOT NULL AND c.id IS NULL
  `).c;

  // 8. Stock reconciliation per inventory item
  out.stockReconciliation = all(db, `
    SELECT
      i.id,
      i.name,
      i.is_liquor,
      i.current_stock,
      i.store_stock,
      i.counter_stock,
      (i.store_stock + i.counter_stock) as logical,
      (i.current_stock - (i.store_stock + i.counter_stock)) as current_diff,
      ROUND(COALESCE(SUM(CASE WHEN sm.movement_type = 'in' THEN sm.quantity ELSE 0 END), 0), 6) as total_in,
      ROUND(COALESCE(SUM(CASE WHEN sm.movement_type = 'out' THEN sm.quantity ELSE 0 END), 0), 6) as total_out,
      ROUND(
        i.current_stock -
        COALESCE(SUM(CASE WHEN sm.movement_type = 'in' THEN sm.quantity ELSE 0 END), 0) +
        COALESCE(SUM(CASE WHEN sm.movement_type = 'out' THEN sm.quantity ELSE 0 END), 0),
        6
      ) as opening_estimate
    FROM inventory_items i
    LEFT JOIN stock_movements sm ON sm.inventory_item_id = i.id
    GROUP BY i.id
    ORDER BY i.id
  `);

  out.reconciliationSummary = one(db, `
    SELECT
      SUM(CASE WHEN current_stock <> (store_stock + counter_stock) THEN 1 ELSE 0 END) as current_vs_logical_mismatch,
      SUM(CASE WHEN (store_stock + counter_stock) < 0 THEN 1 ELSE 0 END) as negative_logical,
      SUM(CASE WHEN current_stock < 0 THEN 1 ELSE 0 END) as negative_current
    FROM inventory_items
  `);

  // 9. Idempotency / duplicates
  out.billsPerOrder = all(db, `
    SELECT order_id, COUNT(*) as bill_count
    FROM bills
    WHERE order_id IS NOT NULL
    GROUP BY order_id
    HAVING COUNT(*) > 1
  `);

  // 10. Settings
  out.settings = all(db, 'SELECT key, value FROM settings ORDER BY key');

  fs.writeFileSync(path.join(OUT_DIR, 'analysis-result.json'), JSON.stringify(out, null, 2));

  // Markdown report
  const md = `# Phase 0 Production Database Analysis

> Source: read-only copy at \`${DB_PATH}\`
> Size: ${out.source.size} bytes
> Schema version: ${out.schemaVersion}

## Row counts

| Table | Count |
|-------|-------|
${tables.map(t => `| ${t} | ${out.rowCounts[t]} |`).join('\n')}

## Inventory summary

| Metric | Count |
|--------|-------|
| Total items | ${out.inventorySummary.total} |
| Negative current_stock | ${out.inventorySummary.negative_current} |
| Negative store_stock | ${out.inventorySummary.negative_store} |
| Negative counter_stock | ${out.inventorySummary.negative_counter} |
| current_stock ≠ store+counter | ${out.inventorySummary.current_mismatch} |

## Liquor OUT movements by reference

| reference_type | count | total_bottles |
|----------------|-------|---------------|
${(out.liquorOutByRef || []).map(r => `| ${r.reference_type || '(blank)'} | ${r.count} | ${r.total_bottles} |`).join('\n')}

## Non-liquor OUT movements by reference

| reference_type | count | total_units |
|----------------|-------|-------------|
${(out.nonLiquorOutByRef || []).map(r => `| ${r.reference_type || '(blank)'} | ${r.count} | ${r.total_units} |`).join('\n')}

## Stock movement types

| movement_type | reference_type | count | total_quantity |
|---------------|----------------|-------|----------------|
${(out.stockMovementTypes || []).map(r => `| ${r.movement_type} | ${r.reference_type || '(blank)'} | ${r.count} | ${r.total_quantity} |`).join('\n')}

## Bill summary

| Metric | Count |
|--------|-------|
| Total bills | ${out.billSummary.total_bills} |
| Unique bill numbers | ${out.billSummary.unique_bill_numbers} |
| Duplicate bill numbers | ${out.billSummary.duplicate_bill_numbers} |
| Bills with paid_at | ${out.billSummary.with_paid_at} |

## Payment migration risk counts

| Category | Count |
|----------|-------|
| A. paid_at AND order.status='paid' | ${out.billOrderPaymentState.A_paid_at_and_order_paid} |
| B. paid_at BUT order.status != 'paid' | ${out.billOrderPaymentState.B_paid_at_but_order_not_paid} |
| C. no paid_at BUT order.status='paid' | ${out.billOrderPaymentState.C_no_paid_at_but_order_paid} |
| D. bill without valid order | ${out.billOrderPaymentState.D_bill_without_valid_order} |

## Bill/order anomalies (examples)

| bill_id | bill_number | order_id | paid_at | order_status | category |
|---------|-------------|----------|---------|--------------|----------|
${(out.billOrderAnomalies || []).map(r => `| ${r.bill_id} | ${r.bill_number} | ${r.order_id} | ${r.paid_at ? 'yes' : 'no'} | ${r.order_status} | ${r.category} |`).join('\n')}

## Duplicate bill numbers

| bill_number | count |
|-------------|-------|
${(out.duplicateBillNumbers || []).map(r => `| ${r.bill_number} | ${r.count} |`).join('\n')}

## Purchase status counts

| status | count | total_amount |
|--------|-------|--------------|
${(out.purchaseStatusCounts || []).map(r => `| ${r.status} | ${r.count} | ${r.total} |`).join('\n')}

## Orphan counts

| Relationship | Orphans |
|--------------|---------|
| order_items without orders | ${out.orphanOrderItems} |
| bills without valid orders | ${out.orphanBills} |
| stock_movements without inventory | ${out.orphanStockMovementsInventory} |
| bill-referenced movements missing bill | ${out.orphanBillReferences} |
| bar_order-referenced movements missing bar_order | ${out.orphanBarOrderReferences} |
| kot-referenced movements missing kot | ${out.orphanKotReferences} |
| purchase-referenced movements missing purchase | ${out.orphanPurchaseReferences} |
| purchase_items without purchases | ${out.orphanPurchaseItems} |
| kot_items without kot tickets | ${out.orphanKotItems} |
| bar_order_items without bar orders | ${out.orphanBarItems} |
| menu_items missing inventory | ${out.orphanMenuInventory} |
| menu_items missing categories | ${out.orphanMenuCategories} |

## Stock reconciliation summary

| Metric | Count |
|--------|-------|
| current_stock ≠ logical (store+counter) | ${out.reconciliationSummary.current_vs_logical_mismatch} |
| Negative logical stock | ${out.reconciliationSummary.negative_logical} |
| Negative current_stock | ${out.reconciliationSummary.negative_current} |

## Idempotency / duplicate order bills

| order_id | bill_count |
|----------|------------|
${(out.billsPerOrder || []).map(r => `| ${r.order_id} | ${r.bill_count} |`).join('\n')}

## Settings

| key | value |
|-----|-------|
${(out.settings || []).map(s => `| ${s.key} | ${s.value} |`).join('\n')}
`;

  fs.writeFileSync(path.join(OUT_DIR, 'PHASE0_DB_ANALYSIS.md'), md);
  console.log('Analysis written to:', OUT_DIR);
  console.log('JSON:', path.join(OUT_DIR, 'analysis-result.json'));
  console.log('MD:', path.join(OUT_DIR, 'PHASE0_DB_ANALYSIS.md'));

  db.close();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
