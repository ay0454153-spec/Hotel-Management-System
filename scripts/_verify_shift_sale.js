// scripts/_verify_shift_sale.js — shiftSale atomicity + happy path.
// Loads the LIVE sarovar DB into memory (never written back), runs real
// migrations, then replays DailyRegisterService.shiftSale:
//   T1 — replacement bill forced to fail → whole shift must roll back
//        (no sales_return row, returned_quantity untouched, no new bill).
//   T2 — valid shift → return + bill both persist, one atomic commit.
// Run: node scripts/_verify_shift_sale.js
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const { runMigrations } = require('../database/db.js');
const DRS = require('../services/register/DailyRegisterService');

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

const DBP = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
if (!fs.existsSync(DBP)) { console.log('No sarovar DB at', DBP); process.exit(2); }

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DBP));
  runMigrations(db);

  const today = new Date().toLocaleDateString('en-CA');
  const todayOpen = !oneRow(db, "SELECT 1 x FROM daily_register_reports WHERE business_date=? AND status='closed'", [today]);
  const date = todayOpen ? today
    : (oneRow(db, "SELECT business_date d FROM daily_register_reports WHERE status!='closed' ORDER BY business_date DESC LIMIT 1") || {}).d;
  if (!date) { console.log('No open register day to test against — skipping live replay'); }
  console.log(`register date under test: ${date || 'n/a'}`);

  if (date) {
    // Source line — a bill_item on a non-voided bill with returnable qty.
    const src = oneRow(db,
      `SELECT bi.id AS bi_id, bi.bill_id, bi.inventory_item_id, bi.quantity, bi.returned_quantity
         FROM bill_items bi JOIN bills b ON b.id = bi.bill_id
        WHERE COALESCE(b.is_voided,0)=0
          AND bi.quantity - COALESCE(bi.returned_quantity,0) > 0
        ORDER BY bi.id DESC LIMIT 1`);
    // Target — a DIFFERENT liquor inventory item that has menu sale options.
    let tgt = null, tgtOpts = null;
    if (src) {
      const cands = allRows(db, 'SELECT id FROM inventory_items WHERE is_liquor=1 AND id != ?', [src.inventory_item_id]);
      for (const c of cands) {
        const o = DRS.getItemSaleOptions(db, c.id);
        if (o.success && o.options.length) { tgt = c.id; tgtOpts = o.options; break; }
      }
    }
    ok('fixture found (returnable line + saleable target)', !!(src && tgt), src ? `bi=${src.bi_id} tgt=${tgt}` : 'no src');

    if (src && tgt) {
      const cntBefore = (tbl) => oneRow(db, `SELECT COUNT(*) c FROM ${tbl}`).c;
      const retBefore = cntBefore('sales_returns');
      const billBefore = cntBefore('bills');
      const payBefore = cntBefore('payments');
      const movBefore = cntBefore('stock_movements');
      const rqBefore = Number(oneRow(db, 'SELECT returned_quantity r FROM bill_items WHERE id=?', [src.bi_id]).r) || 0;

      // ---- T1: force the SECOND half to fail → full rollback ----------
      const t1 = DRS.shiftSale(db, {
        date, billId: src.bill_id, billItemId: src.bi_id, quantity: 1,
        toItemId: tgt, lines: [{ menu_item_id: 999999999, quantity: 1 }],
        userId: 1, idempotencyKey: 't1-rollback',
      });
      ok('T1 shift reports failure', t1.success === false, JSON.stringify(t1).slice(0, 120));
      ok('T1 no sales_return persisted', cntBefore('sales_returns') === retBefore);
      ok('T1 no bill persisted', cntBefore('bills') === billBefore);
      ok('T1 no payment persisted', cntBefore('payments') === payBefore);
      ok('T1 no movement persisted', cntBefore('stock_movements') === movBefore);
      const rq1 = Number(oneRow(db, 'SELECT returned_quantity r FROM bill_items WHERE id=?', [src.bi_id]).r) || 0;
      ok('T1 returned_quantity untouched', rq1 === rqBefore, `${rqBefore}→${rq1}`);

      // ---- T2: valid shift → both halves commit ----------------------
      const line = tgtOpts[0];
      const t2 = DRS.shiftSale(db, {
        date, billId: src.bill_id, billItemId: src.bi_id, quantity: 1,
        toItemId: tgt, lines: [{ menu_item_id: line.menu_item_id, quantity: 1 }],
        userId: 1, paymentMethod: 'cash', idempotencyKey: 't2-ok',
      });
      ok('T2 shift success', t2.success === true, JSON.stringify(t2).slice(0, 160));
      ok('T2 return row persisted', cntBefore('sales_returns') === retBefore + 1);
      ok('T2 bill persisted', cntBefore('bills') === billBefore + 1);
      const rq2 = Number(oneRow(db, 'SELECT returned_quantity r FROM bill_items WHERE id=?', [src.bi_id]).r) || 0;
      ok('T2 returned_quantity +1', rq2 === rqBefore + 1, `${rqBefore}→${rq2}`);
      ok('T2 tx flag cleared', !db._inTx, `db._inTx=${db._inTx}`);
    }
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('VERIFY CRASH:', e.message); process.exit(1); });
