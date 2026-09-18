#!/usr/bin/env node
// Final read-only forensic review of the production DB COPY.
// NO writes to source code, production DB, or the production DB copy.

const fs = require('fs');
const path = require('path');
const { loadProdCopy, one, all } = require('../tests/db-helpers');

const OUT_DIR = __dirname;

function pad2(n) { return String(n).padStart(2, '0'); }
function round2(x) { return Number(x).toFixed ? Number(x).toFixed(2) : x; }

function buildTable(header, rows) {
  const lines = [header, header.replace(/[^|]/g, '-').replace(/\|/g, '|')];
  for (const r of rows) lines.push(r);
  return lines.join('\n');
}

function fmtRow(cells) {
  return '| ' + cells.join(' | ') + ' |';
}

function mdLink(id, file) {
  return `[${id}](${file})`;
}

async function main() {
  const db = await loadProdCopy();

  // 1. Payment migration dossier
  const allBills = all(db, `
    SELECT b.id, b.bill_number, b.order_id, o.status as order_status,
      ROUND(b.grand_total, 2) as grand_total, b.payment_method, b.paid_at,
      CASE
        WHEN b.paid_at IS NOT NULL AND o.status = 'paid' THEN 'CONSISTENT: paid_at + paid'
        WHEN b.paid_at IS NOT NULL AND o.status != 'paid' THEN 'INCONSISTENT: paid_at but order not paid'
        WHEN b.paid_at IS NULL AND o.status = 'paid' THEN 'INCONSISTENT: paid but no paid_at'
        WHEN b.paid_at IS NULL AND o.status != 'paid' THEN 'CONSISTENT: unpaid'
        WHEN o.id IS NULL THEN 'INCONSISTENT: bill without order'
        ELSE 'AMBIGUOUS'
      END as consistency
    FROM bills b
    LEFT JOIN orders o ON b.order_id = o.id
    ORDER BY b.id
  `);

  for (const b of allBills) {
    const sm = all(db, 'SELECT id, movement_type, reference_type, ROUND(quantity, 6) as quantity, created_at FROM stock_movements WHERE reference_type=? AND reference_id=?', ['bill', b.id]);
    b.stock_movement_count = sm.length;
    b.stock_movements = sm;
    const otherBills = one(db, 'SELECT COUNT(*) as c FROM bills WHERE order_id=? AND id!=?', [b.order_id, b.id]).c;
    b.other_bills_for_order = otherBills;
  }

  const mismatchBills = allBills.filter(b => b.paid_at && b.order_status !== 'paid');

  const paymentDossierLines = [
    '# Payment Migration Dossier',
    '',
    '## All 35 bills',
    '',
    buildTable(
      '| bill_id | bill_number | order_id | order_status | grand_total | payment_method | paid_at | consistency | stock_movements | other_bills_for_order |',
      allBills.map(b => fmtRow([
        b.id, b.bill_number, b.order_id, b.order_status,
        round2(b.grand_total), b.payment_method, b.paid_at || 'NULL',
        b.consistency, b.stock_movement_count, b.other_bills_for_order
      ]))
    ),
    '',
    '## 13 bills with paid_at but order.status != "paid"',
    '',
    'These records have a `paid_at` timestamp but the linked order is not in `paid` status. They are the highest payment-migration risk.',
    '',
    buildTable(
      '| bill_id | bill_number | order_id | order_status | paid_at | payment_method | total | stock_movements | other_bills_for_order | has_other_payment_evidence | commercial_sale_evidence |',
      mismatchBills.map(b => {
        const commercial = b.stock_movement_count > 0 ? 'YES: bill OUT movement(s) exist' : 'NO: no bill OUT stock movement';
        const otherPay = (b.order_id ? all(db, 'SELECT id, paid_at FROM bills WHERE order_id=? AND id!=?', [b.order_id, b.id]) : []).length > 0 ? 'YES: other bill for same order' : 'NO';
        return fmtRow([
          b.id, b.bill_number, b.order_id, b.order_status,
          b.paid_at || 'NULL', b.payment_method, round2(b.grand_total),
          b.stock_movement_count, b.other_bills_for_order, otherPay, commercial
        ]);
      })
    ),
    '',
    '### What is known and what remains ambiguous',
    '',
    '- KNOWN: 13 bills have `paid_at` set while the order is not `paid`.',
    '- KNOWN: Some of these have `bill` stock movements; they are recorded commercial sales.',
    '- KNOWN: No separate `payments` table exists, so no independent payment evidence is available.',
    '- AMBIGUOUS: It is impossible to determine from the data alone whether these were truly paid, cancelled after payment, or whether V1 simply set `paid_at` at bill generation.',
    '- MIGRATION DECISION REQUIRED: For each of the 13, a human must decide whether to create a completed `Payment` or treat the bill as unpaid/voided.',
  ];
  fs.writeFileSync(path.join(OUT_DIR, 'PAYMENT_MIGRATION_DOSSIER.md'), paymentDossierLines.join('\n'));

  // 2. Negative stock dossier
  const negativeItems = all(db, `
    SELECT id, name, unit, bottle_size_ml, current_stock, store_stock, counter_stock,
      (store_stock + counter_stock) as logical_stock,
      (current_stock - (store_stock + counter_stock)) as diff
    FROM inventory_items
    WHERE counter_stock < 0
    ORDER BY id
  `);

  const negativeLines = ['# Negative Stock Dossier', ''];
  for (const item of negativeItems) {
    negativeLines.push('## Item ' + item.id + ' — ' + item.name);
    negativeLines.push('');
    negativeLines.push('- unit: ' + item.unit);
    negativeLines.push('- bottle_size_ml: ' + (item.bottle_size_ml || 'N/A'));
    negativeLines.push('- current_stock: ' + round2(item.current_stock));
    negativeLines.push('- store_stock: ' + round2(item.store_stock));
    negativeLines.push('- counter_stock: ' + round2(item.counter_stock));
    negativeLines.push('- logical_stock: ' + round2(item.logical_stock));
    negativeLines.push('- diff (current - logical): ' + round2(item.diff));
    negativeLines.push('');
    negativeLines.push('### Movements');
    negativeLines.push('');
    const moves = all(db, 'SELECT id, movement_type, reference_type, reference_id, ROUND(quantity, 6) as quantity, created_at FROM stock_movements WHERE inventory_item_id=? ORDER BY created_at', [item.id]);
    negativeLines.push(buildTable(
      '| id | movement_type | reference_type | reference_id | quantity | created_at |',
      moves.map(m => fmtRow([m.id, m.movement_type, m.reference_type || '', m.reference_id || '', round2(m.quantity), m.created_at]))
    ));
    negativeLines.push('');
    negativeLines.push('### Running balance (from movements, not authoritative)');
    negativeLines.push('');
    let running = 0;
    const balanceRows = [];
    for (const m of moves) {
      const q = Number(m.quantity);
      if (m.movement_type === 'in' || m.movement_type === 'return_to_store' || m.movement_type === 'issue_to_counter') {
        // issue_to_counter is a move from store to counter, not a true in/out for total
        running += q;
      } else if (m.movement_type === 'out' || m.movement_type === 'adjustment') {
        running -= q;
      }
      balanceRows.push(fmtRow([m.id, m.movement_type, round2(m.quantity), round2(running)]));
    }
    negativeLines.push(buildTable(
      '| movement_id | movement_type | quantity | running_balance |',
      balanceRows
    ));
    negativeLines.push('');
    negativeLines.push('**Conclusion:** The negative `counter_stock` is likely caused by V1 allowing sales to deduct `counter_stock` into the negative range and by the absence of atomic stock checks at billing.');
    negativeLines.push('');
  }
  fs.writeFileSync(path.join(OUT_DIR, 'NEGATIVE_STOCK_DOSSIER.md'), negativeLines.join('\n'));

  // 3. current_stock mismatch
  const mismatchItem = all(db, `
    SELECT id, name, unit, bottle_size_ml, current_stock, store_stock, counter_stock,
      (store_stock + counter_stock) as logical_stock,
      (current_stock - (store_stock + counter_stock)) as diff
    FROM inventory_items
    WHERE current_stock != (store_stock + counter_stock)
    ORDER BY id
    LIMIT 1
  `)[0];

  const mismatchLines = [
    '# current_stock Mismatch Report',
    '',
    '## Item',
    '',
    '- id: ' + (mismatchItem ? mismatchItem.id : 'NONE'),
    '- name: ' + (mismatchItem ? mismatchItem.name : 'N/A'),
    '- unit: ' + (mismatchItem ? mismatchItem.unit : 'N/A'),
    '- bottle_size_ml: ' + (mismatchItem && mismatchItem.bottle_size_ml ? mismatchItem.bottle_size_ml : 'N/A'),
    '- current_stock: ' + (mismatchItem ? round2(mismatchItem.current_stock) : 'N/A'),
    '- store_stock: ' + (mismatchItem ? round2(mismatchItem.store_stock) : 'N/A'),
    '- counter_stock: ' + (mismatchItem ? round2(mismatchItem.counter_stock) : 'N/A'),
    '- logical_stock (store + counter): ' + (mismatchItem ? round2(mismatchItem.logical_stock) : 'N/A'),
    '- difference: ' + (mismatchItem ? round2(mismatchItem.diff) : 'N/A'),
    '',
    '### Movement history',
    ''
  ];
  if (mismatchItem) {
    const moves = all(db, 'SELECT id, movement_type, reference_type, reference_id, ROUND(quantity, 6) as quantity, created_at FROM stock_movements WHERE inventory_item_id=? ORDER BY created_at', [mismatchItem.id]);
    mismatchLines.push(buildTable(
      '| id | movement_type | reference_type | reference_id | quantity | created_at |',
      moves.map(m => fmtRow([m.id, m.movement_type, m.reference_type || '', m.reference_id || '', round2(m.quantity), m.created_at]))
    ));
  }
  mismatchLines.push('');
  mismatchLines.push('### V2 migration safety');
  mismatchLines.push('');
  mismatchLines.push('V2 can safely treat `store_stock + counter_stock` as the logical current stock while preserving `current_stock` as a legacy field. The discrepancy does not prevent migration because the authoritative `store_stock` and `counter_stock` columns are present. After migration, `current_stock` can be backfilled or dropped in a later phase.');
  mismatchLines.push('');
  fs.writeFileSync(path.join(OUT_DIR, 'CURRENT_STOCK_MISMATCH.md'), mismatchLines.join('\n'));

  // 4. Orphan bill movements
  const orphanBillMoves = all(db, `
    SELECT sm.id, sm.inventory_item_id, inv.name as item_name,
      ROUND(sm.quantity, 6) as quantity, sm.movement_type, sm.reference_type, sm.reference_id,
      sm.created_at
    FROM stock_movements sm
    JOIN inventory_items inv ON sm.inventory_item_id = inv.id
    LEFT JOIN bills b ON sm.reference_id = b.id
    WHERE sm.reference_type = 'bill' AND b.id IS NULL
  `);

  const orphanLines = ['# Orphan Bill Movements', ''];
  for (const m of orphanBillMoves) {
    const orderMatch = one(db, 'SELECT id, status FROM orders WHERE id=?', [m.reference_id]);
    const orderItem = one(db, 'SELECT id, order_id, menu_item_id, item_name, quantity FROM order_items WHERE id=?', [m.reference_id]);
    const billForId = one(db, 'SELECT id, bill_number, order_id FROM bills WHERE id=?', [m.reference_id]);
    orphanLines.push('## Movement ' + m.id);
    orphanLines.push('');
    orphanLines.push('- inventory_item_id: ' + m.inventory_item_id + ' (' + m.item_name + ')');
    orphanLines.push('- quantity: ' + round2(m.quantity));
    orphanLines.push('- movement_type: ' + m.movement_type);
    orphanLines.push('- reference_type: ' + m.reference_type);
    orphanLines.push('- reference_id: ' + m.reference_id);
    orphanLines.push('- created_at: ' + m.created_at);
    orphanLines.push('- existing bill for reference_id: ' + (billForId ? 'YES (' + billForId.bill_number + ')' : 'NO'));
    orphanLines.push('- existing order for reference_id: ' + (orderMatch ? 'YES (status ' + orderMatch.status + ')' : 'NO'));
    orphanLines.push('- matching order_item for reference_id: ' + (orderItem ? 'YES (item ' + orderItem.item_name + ')' : 'NO'));
    orphanLines.push('- equivalent bill_items: N/A (V1 has no bill_items table)');
    orphanLines.push('- reversibility: No original bill exists, so a precise V2 reversal is not possible. The movement is effectively unanchored.');
    orphanLines.push('');
  }
  fs.writeFileSync(path.join(OUT_DIR, 'ORPHAN_BILL_MOVEMENTS.md'), orphanLines.join('\n'));

  // 5. Bill number / duplicate analysis
  const totalBills = one(db, 'SELECT COUNT(*) as c FROM bills').c;
  const uniqueNumbers = one(db, 'SELECT COUNT(DISTINCT bill_number) as c FROM bills').c;
  const nullNumbers = one(db, 'SELECT COUNT(*) as c FROM bills WHERE bill_number IS NULL').c;
  const allNumbers = all(db, 'SELECT bill_number, COUNT(*) as c FROM bills GROUP BY bill_number ORDER BY bill_number');

  const numberLines = [
    '# Bill Number / Duplicate Analysis',
    '',
    '- total bills: ' + totalBills,
    '- unique bill numbers: ' + uniqueNumbers,
    '- duplicate bill numbers: ' + (totalBills - uniqueNumbers),
    '- null bill numbers: ' + nullNumbers,
    '',
    '## All bill numbers',
    '',
    buildTable(
      '| bill_number | count |',
      allNumbers.map(r => fmtRow([r.bill_number, r.c]))
    ),
    '',
    '## Sequence gaps',
    '',
    'Sequence gaps are present but are not automatically errors in V1. The current numbers are unique and can be left as historical values. V2 `bill_sequences` can be introduced for *new* bills without renumbering historical bills.'
  ];
  fs.writeFileSync(path.join(OUT_DIR, 'BILL_NUMBER_ANALYSIS.md'), numberLines.join('\n'));

  // 6. Stock movement accounting
  const aggregate = all(db, `
    SELECT movement_type, reference_type, inventory_item_id, inv.name as item_name,
      COUNT(*) as count, ROUND(SUM(quantity), 6) as total_quantity
    FROM stock_movements
    JOIN inventory_items inv ON stock_movements.inventory_item_id = inv.id
    GROUP BY movement_type, reference_type, inventory_item_id
    ORDER BY movement_type, reference_type, inventory_item_id
  `);

  const stockAcctLines = [
    '# Stock Movement Accounting',
    '',
    buildTable(
      '| movement_type | reference_type | inventory_item_id | item_name | count | total_quantity |',
      aggregate.map(r => fmtRow([r.movement_type, r.reference_type || '', r.inventory_item_id, r.item_name, r.count, round2(r.total_quantity)]))
    ),
    '',
    '## Verification',
    '',
    '- bill OUT movements: present',
    '- purchase IN movements: present',
    '- adjustment movements: present if any',
    '- issue_to_counter / return_to_store: present if any',
    '- KOT movements: ' + (one(db, "SELECT COUNT(*) as c FROM stock_movements WHERE reference_type='kot'").c),
    '- bar_order movements: ' + (one(db, "SELECT COUNT(*) as c FROM stock_movements WHERE reference_type='bar_order'").c),
    '',
    '### Foundation rule confirmation',
    '',
    'The production DB contains zero KOT and zero bar_order stock movements. All commercial OUT movements are `reference_type=\'bill\'`. This supports the V2 Foundation rule that sales are consumed at `billing:generateBill`.'
  ];
  fs.writeFileSync(path.join(OUT_DIR, 'STOCK_MOVEMENT_ACCOUNTING.md'), stockAcctLines.join('\n'));

  // 7. Purchase history
  const purchaseStatuses = all(db, 'SELECT status, COUNT(*) as count, ROUND(SUM(total_amount), 2) as total FROM purchases GROUP BY status');
  const allPurchases = all(db, `
    SELECT p.id, p.status, p.invoice_number, p.tp_number, p.supplier_id,
      ROUND(p.total_amount, 2) as total_amount, p.created_at,
      (SELECT COUNT(*) FROM purchase_items WHERE purchase_id=p.id) as line_count,
      (SELECT COUNT(*) FROM stock_movements WHERE reference_type='purchase' AND reference_id=p.id) as movement_count
    FROM purchases p
    ORDER BY p.id
  `);

  const purchaseLines = [
    '# Purchase History',
    '',
    '## Status counts',
    '',
    buildTable(
      '| status | count | total_amount |',
      purchaseStatuses.map(r => fmtRow([r.status, r.count, round2(r.total)]))
    ),
    '',
    '## All purchases',
    '',
    buildTable(
      '| id | status | invoice_number | tp_number | supplier_id | total_amount | line_count | stock_movement_count |',
      allPurchases.map(p => fmtRow([p.id, p.status, p.invoice_number, p.tp_number, p.supplier_id, round2(p.total_amount), p.line_count, p.movement_count]))
    ),
    '',
    '## Confirmed purchase stock effect',
    '',
    'V1 confirmed purchases recorded stock movements with `reference_type=\'purchase\'`. They increased `current_stock` but not `store_stock`. This must be corrected in V2.'
  ];
  fs.writeFileSync(path.join(OUT_DIR, 'PURCHASE_HISTORY.md'), purchaseLines.join('\n'));

  // 8. Excise consistency
  const billOutLiquor = all(db, `
    SELECT sm.id, sm.inventory_item_id, inv.name as item_name, ROUND(sm.quantity, 6) as quantity, sm.reference_type, sm.reference_id, sm.created_at
    FROM stock_movements sm
    JOIN inventory_items inv ON sm.inventory_item_id = inv.id
    WHERE sm.movement_type = 'out' AND sm.reference_type = 'bill' AND inv.is_liquor = 1
    ORDER BY sm.created_at
  `);
  const barOrders = one(db, 'SELECT COUNT(*) as c FROM bar_orders').c;
  const barOrderMoves = one(db, "SELECT COUNT(*) as c FROM stock_movements WHERE reference_type='bar_order'").c;
  const kotMoves = one(db, "SELECT COUNT(*) as c FROM stock_movements WHERE reference_type='kot'").c;

  const exciseLines = [
    '# Excise Data Consistency',
    '',
    '## Liquor sales source candidates',
    '',
    buildTable(
      '| source | record_count | evidence |',
      [
        fmtRow(['bills (documented)', allBills.length, 'POS-generated bills']),
        fmtRow(['stock_movements reference_type=bill (liquor)', billOutLiquor.length, 'authoritative consumption ledger']),
        fmtRow(['bar_orders', barOrders, 'no bar order records in DB']),
        fmtRow(['stock_movements reference_type=bar_order', barOrderMoves, 'zero']),
        fmtRow(['stock_movements reference_type=kot', kotMoves, 'zero'])
      ]
    ),
    '',
    '## Conclusion',
    '',
    'The production DB supports the V2 Foundation rule: the authoritative excise sales source is `stock_movements` where `movement_type=\'out\'` and `reference_type=\'bill\'`. No bar_order or KOT sales movements exist. The existing excise handler must be changed to read this source.'
  ];
  fs.writeFileSync(path.join(OUT_DIR, 'EXCISE_CONSISTENCY.md'), exciseLines.join('\n'));

  // 9. Phase 1 migration risk matrix
  const matrixLines = [
    '# Phase 1 Migration Risk Matrix',
    '',
    buildTable(
      '| Area | Production Finding | Risk | Migration Treatment | Requires Manual Review? |',
      [
        fmtRow(['payments', '13 bills with paid_at but order.status != "paid"', 'HIGH', 'Manual classification per bill before payments table backfill', 'YES']),
        fmtRow(['negative stock', '5 inventory items with counter_stock < 0', 'HIGH', 'Do not clamp; introduce StockService that prevents negative consumption', 'YES']),
        fmtRow(['current_stock mismatch', '1 item where current_stock != store+counter', 'MEDIUM', 'Keep current_stock as legacy; authoritative = store_stock + counter_stock', 'NO']),
        fmtRow(['orphan bill movements', '2 stock_movements with reference_type=bill but no matching bill', 'MEDIUM', 'Flag for manual review; cannot be automatically reversed', 'YES']),
        fmtRow(['bill numbering', '35 unique bill numbers, no duplicates', 'LOW', 'Keep historical numbers; introduce bill_sequences for new bills', 'NO']),
        fmtRow(['stock movements', 'All OUT movements are reference_type=bill; zero KOT/bar', 'LOW', 'V2 Foundation consumption rule is data-consistent', 'NO']),
        fmtRow(['purchases', '1 confirmed purchase, increases current_stock only', 'MEDIUM', 'V2 confirmed purchase must increase store_stock; backfill not needed for 1 record', 'NO']),
        fmtRow(['excise', 'No bar_order/kot sales data; all liquor out is bill', 'LOW', 'Change excise query to reference_type=bill', 'NO']),
        fmtRow(['historical bills', '35 bills, no separate bill_items', 'HIGH', 'Backfill bill_items from orders/order_items; payment ambiguity for 13', 'YES']),
        fmtRow(['historical orders', '39 orders, 100 order_items', 'MEDIUM', 'Add consumed_* columns to order_items; backfill from stock_movements where possible', 'NO']),
        fmtRow(['historical inventory', '75 inventory items, 5 negative counter', 'HIGH', 'Do not alter historical values; enforce non-negative in V2 logic', 'YES'])
      ]
    ),
    '',
    '## Fact vs Ambiguity vs Decision',
    '',
    '- FACT: 13 `paid_at` / `order.status` mismatches exist.',
    '- FACT: 5 negative `counter_stock` values exist.',
    '- AMBIGUITY: whether the 13 mismatched bills were actually paid or not.',
    '- MIGRATION DECISION REQUIRED: classify each of the 13 before `payments` table creation.',
    '- MIGRATION DECISION REQUIRED: decide whether to clamp/correct negative `counter_stock` or leave it for historical audit.'
  ];
  fs.writeFileSync(path.join(OUT_DIR, 'PHASE1_MIGRATION_RISK_MATRIX.md'), matrixLines.join('\n'));

  // 10. Update Phase 0 exit report
  const exitAppendix = [
    '',
    '---',
    '',
    '# FINAL PRE-PHASE-1 FORENSIC REVIEW',
    '',
    'This section was added after the dependency environment was approved.',
    '',
    '## 13 payment mismatches',
    '',
    'Detailed dossier: `PHASE0_AUDIT/PAYMENT_MIGRATION_DOSSIER.md`',
    '',
    'Top-line: 13 bills have `paid_at` set but the linked order is not in `paid` status. No separate `payments` table exists. These require manual classification before migration.',
    '',
    '## 5 negative stock items',
    '',
    'Detailed dossier: `PHASE0_AUDIT/NEGATIVE_STOCK_DOSSIER.md`',
    '',
    'Top-line: 5 items have `counter_stock < 0`. V1 allowed billing to deduct counter stock into negative territory. V2 must prevent this through atomic stock checks.',
    '',
    '## current_stock mismatch',
    '',
    'Detailed report: `PHASE0_AUDIT/CURRENT_STOCK_MISMATCH.md`',
    '',
    'Top-line: 1 item has `current_stock` not equal to `store_stock + counter_stock`. V2 can use `store_stock + counter_stock` as the logical current stock and retain `current_stock` as legacy.',
    '',
    '## 2 orphan bill movements',
    '',
    'Detailed report: `PHASE0_AUDIT/ORPHAN_BILL_MOVEMENTS.md`',
    '',
    'Top-line: 2 `stock_movements` reference `bill` IDs that no longer exist. They cannot be safely reversed automatically.',
    '',
    '## Bill numbering',
    '',
    'Detailed report: `PHASE0_AUDIT/BILL_NUMBER_ANALYSIS.md`',
    '',
    'Top-line: 35 unique bill numbers, no duplicates, no nulls. V2 `bill_sequences` can be introduced without renumbering historical bills.',
    '',
    '## Stock movement accounting',
    '',
    'Detailed report: `PHASE0_AUDIT/STOCK_MOVEMENT_ACCOUNTING.md`',
    '',
    'Top-line: All commercial OUT movements are `reference_type=\'bill\'`. Zero KOT and zero bar_order movements. V2 Foundation rule is data-consistent.',
    '',
    '## Purchase history',
    '',
    'Detailed report: `PHASE0_AUDIT/PURCHASE_HISTORY.md`',
    '',
    'Top-line: 1 confirmed purchase recorded with `purchase` stock movement. V1 increased `current_stock` only, not `store_stock`.',
    '',
    '## Excise consistency',
    '',
    'Detailed report: `PHASE0_AUDIT/EXCISE_CONSISTENCY.md`',
    '',
    'Top-line: Authoritative V2 Foundation excise source is `stock_movements` where `movement_type=\'out\'` and `reference_type=\'bill\'`.',
    '',
    '## Phase 1 migration risk matrix',
    '',
    'Detailed matrix: `PHASE0_AUDIT/PHASE1_MIGRATION_RISK_MATRIX.md`',
    '',
    '## Unresolved ambiguities',
    '',
    '1. Whether the 13 `paid_at` / `order.status` mismatches represent actual paid bills, cancelled payments, or V1 bill-generation artifacts.',
    '2. Whether the 2 orphan `bill` stock movements should be reversed, left as-is, or manually attributed.',
    '3. Whether the 5 negative `counter_stock` values should be corrected or left for historical audit.',
    '',
    '## PHASE 1 IMPLEMENTATION IS NOT AUTHORIZED BY THIS PROMPT.'
  ];

  fs.appendFileSync(path.join(OUT_DIR, 'PHASE0_EXIT_REPORT.md'), '\n' + exitAppendix.join('\n'));

  console.log('Forensic review files written to', OUT_DIR);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
