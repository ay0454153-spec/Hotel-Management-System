// scripts/_verify_sales_return.js — sales-return verification.
// Loads the LIVE sarovar DB into memory (file is never written back), runs
// the real runMigrations (v103 applied in memory), then replays the exact
// BillingTransactionService.returnBillItems path end-to-end:
//   stock restore per line movement, refunded-payment cap, khata credit,
//   returned_quantity accumulation, over-return rejection, idempotent replay.
// Run: node scripts/_verify_sales_return.js
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const { runMigrations } = require('../database/db.js');
const { BillingTransactionService } = require('../services/commercial/BillingTransactionService');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name} ${extra}`); }
};
const allRows = (db, sql, params = []) => {
  const s = db.prepare(sql); s.bind(params);
  const out = []; while (s.step()) out.push(s.getAsObject()); s.free(); return out;
};
const oneRow = (db, sql, params = []) => allRows(db, sql, params)[0] || null;
const lastId = (db) => oneRow(db, 'SELECT last_insert_rowid() AS id').id;

const DBP = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DBP)); // in-memory copy — live file untouched

  // ---- real migrations ----
  try { runMigrations(db); ok('runMigrations clean through v103', true); }
  catch (e) { ok('runMigrations', false, e.message); process.exit(1); }
  const ver = oneRow(db, 'SELECT MAX(version) AS v FROM schema_version');
  ok('schema_version = 103', ver && ver.v === 103, `v=${ver && ver.v}`);

  // ---- v103 schema assertions ----
  for (const t of ['sales_returns', 'sales_return_items']) {
    const has = oneRow(db, "SELECT name FROM sqlite_master WHERE type='table' AND name=?", [t]);
    ok(`table ${t} exists`, !!has);
  }
  const biCols = allRows(db, 'PRAGMA table_info(bill_items)').map(c => c.name);
  ok('bill_items.returned_quantity exists', biCols.includes('returned_quantity'));

  // ---- fixtures: one liquor SKU + one food SKU -------------------------
  const liq = oneRow(db, "SELECT id, name, bottle_size_ml, counter_stock FROM inventory_items WHERE is_liquor=1 AND bottle_size_ml IS NOT NULL LIMIT 1");
  const food = oneRow(db, "SELECT id, name, store_stock FROM inventory_items WHERE COALESCE(is_liquor,0)=0 LIMIT 1");
  ok('liquor fixture SKU found', !!liq, liq && liq.id);
  ok('food fixture SKU found', !!food, food && food.id);
  if (!liq || !food) { console.log(`${pass} pass / ${fail} fail`); process.exit(1); }

  const liqStockBefore = Number(liq.counter_stock) || 0;
  const foodStockBefore = Number(food.store_stock) || 0;

  // ---- Bill A: cash-settled, 2 lines, 10% discount share ----------------
  // subtotal 1000 → grand 900. Liquor line 2 × ₹500 (peg 60ml of bottle),
  // food line 4 × ₹... recompute: keep liquor 2×400=800 + food 1×200=200.
  db.run("INSERT INTO orders (table_id, status, created_at) VALUES (NULL,'paid',datetime('now','localtime'))");
  const orderA = lastId(db);
  db.run(`INSERT INTO bills (order_id, bill_number, subtotal, grand_total, payment_method, billed_at, paid_at, is_voided)
          VALUES (?, 'TEST-RET-0001', 1000, 900, 'cash', datetime('now','localtime'), datetime('now','localtime'), 0)`, [orderA]);
  const billA = lastId(db);
  db.run(`INSERT INTO order_items (order_id, menu_item_id, item_name, quantity, unit_price)
          VALUES (?, NULL, 'TEST Peg', 2, 400)`, [orderA]);
  const oiLiq = lastId(db);
  db.run(`INSERT INTO order_items (order_id, menu_item_id, item_name, quantity, unit_price)
          VALUES (?, NULL, 'TEST Fry', 1, 200)`, [orderA]);
  const oiFood = lastId(db);
  db.run(`INSERT INTO bill_items (bill_id, order_item_id, menu_item_id, inventory_item_id, item_name_snapshot, quantity, unit_price, line_total)
          VALUES (?, ?, NULL, ?, 'TEST Peg', 2, 400, 800)`, [billA, oiLiq, liq.id]);
  const biLiq = lastId(db);
  db.run(`INSERT INTO bill_items (bill_id, order_item_id, menu_item_id, inventory_item_id, item_name_snapshot, quantity, unit_price, line_total)
          VALUES (?, ?, NULL, ?, 'TEST Fry', 1, 200, 200)`, [billA, oiFood, food.id]);
  const biFood = lastId(db);
  // Consumption movements tagged to the bill lines (0.08 bottle = 60/750).
  db.run(`INSERT INTO stock_movements (inventory_item_id, movement_type, reference_type, reference_id, quantity, bill_item_id, created_at)
          VALUES (?, 'out', 'bill', ?, 0.08, ?, datetime('now','localtime'))`, [liq.id, billA, biLiq]);
  db.run(`INSERT INTO stock_movements (inventory_item_id, movement_type, reference_type, reference_id, quantity, bill_item_id, created_at)
          VALUES (?, 'out', 'bill', ?, 1, ?, datetime('now','localtime'))`, [food.id, billA, biFood]);
  db.run(`INSERT INTO payments (bill_id, amount, method, status, created_at, completed_at)
          VALUES (?, 900, 'cash', 'completed', datetime('now','localtime'), datetime('now','localtime'))`, [billA]);

  const svc = new BillingTransactionService(db);

  // ---- Return 1: 1× peg + full food line (returnedSubtotal 600 = 60%) ----
  const r1 = svc.returnBillItems({
    billId: billA,
    items: [{ bill_item_id: biLiq, quantity: 1 }, { bill_item_id: biFood, quantity: 1 }],
    reason: 'verify', refundMethod: 'cash',
    idempotencyKey: 'verify-ret-1'
  });
  ok('returnNumber minted (RTN-####)', /^RTN-\d{4,}$/.test(r1.returnNumber), r1.returnNumber);
  // 600/1000 = 60% share of grand 900 → refund 540
  ok('proportional refund = 540', Math.abs(r1.refundAmount - 540) < 0.01, r1.refundAmount);
  ok('khataCredit = 0 on paid bill', Math.abs(r1.khataCredit) < 0.01, r1.khataCredit);

  const sr = oneRow(db, 'SELECT * FROM sales_returns WHERE id = ?', [r1.returnId]);
  ok('sales_returns row persisted', !!sr && Number(sr.bill_id) === billA);
  const sri = allRows(db, 'SELECT * FROM sales_return_items WHERE return_id = ?', [r1.returnId]);
  ok('2 return items persisted', sri.length === 2, sri.length);

  const refundRow = oneRow(db, `SELECT * FROM payments WHERE bill_id=? AND status='refunded' AND reference=?`, [billA, `sales_return:${r1.returnId}`]);
  ok('refunded payment row = 540 cash', !!refundRow && Math.abs(Number(refundRow.amount) - 540) < 0.01 && refundRow.method === 'cash');

  // Stock: liquor restored 0.08/2 = 0.04 to COUNTER; food restored 1 to STORE.
  const liqAfter = Number(oneRow(db, 'SELECT counter_stock c FROM inventory_items WHERE id=?', [liq.id]).c);
  const foodAfter = Number(oneRow(db, 'SELECT store_stock s FROM inventory_items WHERE id=?', [food.id]).s);
  ok('liquor counter_stock +0.04', Math.abs(liqAfter - liqStockBefore - 0.04) < 0.0001, `${liqStockBefore}→${liqAfter}`);
  ok('food store_stock +1', Math.abs(foodAfter - foodStockBefore - 1) < 0.0001, `${foodStockBefore}→${foodAfter}`);

  const srm = allRows(db, `SELECT * FROM stock_movements WHERE reference_type='sales_return' AND reference_id=?`, [r1.returnId]);
  ok('2 sales_return movements', srm.length === 2 && srm.every(m => m.movement_type === 'in'), srm.length);

  const retQty = oneRow(db, 'SELECT returned_quantity r FROM bill_items WHERE id=?', [biLiq]).r;
  ok('bill_items.returned_quantity = 1', Number(retQty) === 1, retQty);

  // ---- Idempotent replay — same key returns stored result, no double ----
  const r1b = svc.returnBillItems({
    billId: billA,
    items: [{ bill_item_id: biLiq, quantity: 1 }, { bill_item_id: biFood, quantity: 1 }],
    refundMethod: 'cash', idempotencyKey: 'verify-ret-1'
  });
  const liqAfterReplay = Number(oneRow(db, 'SELECT counter_stock c FROM inventory_items WHERE id=?', [liq.id]).c);
  ok('replay returns same result', r1b.returnId === r1.returnId && Math.abs(r1b.refundAmount - 540) < 0.01);
  ok('replay does NOT re-restore stock', Math.abs(liqAfterReplay - liqAfter) < 0.0001);
  const sriCount = allRows(db, 'SELECT COUNT(*) n FROM sales_return_items WHERE return_id=?', [r1.returnId])[0].n;
  ok('replay does NOT duplicate items', sriCount === 2, sriCount);

  // ---- Cap: liquor billed 2, returned 1 — another 2 must reject ---------
  let rejected = null;
  try {
    svc.returnBillItems({ billId: billA, items: [{ bill_item_id: biLiq, quantity: 2 }], refundMethod: 'cash' });
  } catch (e) { rejected = e; }
  ok('over-return rejected (RETURN_EXCEEDS_REMAINING)', rejected && rejected.code === 'RETURN_EXCEEDS_REMAINING', rejected && rejected.code);

  // ---- Voided bill refuses return ---------------------------------------
  db.run('UPDATE bills SET is_voided=1 WHERE id=?', [billA]);
  let voidReject = null;
  try {
    svc.returnBillItems({ billId: billA, items: [{ bill_item_id: biLiq, quantity: 1 }], refundMethod: 'cash' });
  } catch (e) { voidReject = e; }
  ok('voided bill rejected', voidReject && voidReject.code === 'BILL_VOIDED', voidReject && voidReject.code);
  db.run('UPDATE bills SET is_voided=0 WHERE id=?', [billA]);

  // ---- Bill B: khata pending, no payments — return credits outstanding --
  db.run("INSERT INTO orders (table_id, status, created_at) VALUES (NULL,'paid',datetime('now','localtime'))");
  const orderB = lastId(db);
  db.run(`INSERT INTO bills (order_id, bill_number, subtotal, grand_total, payment_method, khata_status, billed_at, is_voided)
          VALUES (?, 'TEST-RET-0002', 300, 300, 'khata', 'pending', datetime('now','localtime'), 0)`, [orderB]);
  const billB = lastId(db);
  db.run(`INSERT INTO order_items (order_id, menu_item_id, item_name, quantity, unit_price)
          VALUES (?, NULL, 'TEST Fry 2', 3, 100)`, [orderB]);
  const oiB = lastId(db);
  db.run(`INSERT INTO bill_items (bill_id, order_item_id, menu_item_id, inventory_item_id, item_name_snapshot, quantity, unit_price, line_total)
          VALUES (?, ?, NULL, ?, 'TEST Fry 2', 3, 100, 300)`, [billB, oiB, food.id]);
  const biB = lastId(db);
  db.run(`INSERT INTO stock_movements (inventory_item_id, movement_type, reference_type, reference_id, quantity, bill_item_id, created_at)
          VALUES (?, 'out', 'bill', ?, 3, ?, datetime('now','localtime'))`, [food.id, billB, biB]);

  const r2 = svc.returnBillItems({
    billId: billB, items: [{ bill_item_id: biB, quantity: 1 }],
    refundMethod: 'cash', idempotencyKey: 'verify-ret-2'
  });
  // 100/300 share → 100 khata credit, zero cash out
  ok('khata refundAmount = 0 (nothing collected)', Math.abs(r2.refundAmount) < 0.01, r2.refundAmount);
  ok('khataCredit = 100', Math.abs(r2.khataCredit - 100) < 0.01, r2.khataCredit);
  const srB = oneRow(db, 'SELECT refund_method m FROM sales_returns WHERE id=?', [r2.returnId]);
  ok('refund_method = khata_adjust', srB && srB.m === 'khata_adjust', srB && srB.m);
  const noRefund = allRows(db, `SELECT * FROM payments WHERE bill_id=? AND status='refunded'`, [billB]);
  ok('no refund payment written for khata', noRefund.length === 0, noRefund.length);

  console.log(`\n${pass} pass / ${fail} fail`);
  process.exit(fail ? 1 : 0);
})();
