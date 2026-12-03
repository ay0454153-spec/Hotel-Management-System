// Read-only verification: v116 cost_history migration + as-of-date margin
// costing, run against an IN-MEMORY COPY of the sarovar DB — never writes back.
// Pattern follows scripts/_verify_vat_tp.js (electron ipcMain + getDb stubbed).
const path = require('path');
const Module = require('module');
const { loadProdCopy } = require('../tests/db-helpers');
const { runMigrations } = require('../database/db');

let pass = 0, fail = 0;
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${detail}`); }
};

(async () => {
  const db = await loadProdCopy(
    path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db'));

  runMigrations(db);
  const ver = db.exec('SELECT MAX(version) v FROM schema_version')[0].values[0][0];
  console.log('schema_version:', ver);

  // ---- 1. migration shape ------------------------------------------------
  const tbl = db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='cost_history'");
  check('cost_history table exists', tbl.length > 0 && tbl[0].values.length > 0);
  const chCount = db.exec('SELECT COUNT(*) c FROM cost_history')[0].values[0][0];
  console.log('cost_history rows:', chCount);
  check('backfill produced rows', chCount > 0);
  const sources = db.exec('SELECT source, COUNT(*) c FROM cost_history GROUP BY source')[0].values;
  console.log('sources:', JSON.stringify(sources));

  // Backfill correctness spot-check: for one item with purchases, the last
  // backfill cost should equal the confirm-path conversion of its newest rate.
  const spot = db.exec(`
    SELECT pi.inventory_item_id, pi.rate, p.invoice_date
    FROM purchase_items pi JOIN purchases p ON p.id = pi.purchase_id
    WHERE pi.inventory_item_id IS NOT NULL AND p.status != 'cancelled' AND pi.rate > 0
    ORDER BY p.invoice_date DESC, pi.id DESC LIMIT 1`);
  if (spot[0].values.length) {
    const [itemId, rate, invDate] = spot[0].values[0];
    const hist = db.exec(
      `SELECT cost_per_unit, recorded_at FROM cost_history WHERE inventory_item_id = ${itemId} ORDER BY recorded_at DESC, id DESC LIMIT 1`);
    check('latest backfill matches latest purchase rate',
      hist[0].values.length > 0 && Math.abs(hist[0].values[0][0] - rate) < 0.001,
      `hist=${JSON.stringify(hist[0].values)} rate=${rate}`);
    console.log(`  spot item ${itemId}: rate ${rate} @ ${invDate} → history ${JSON.stringify(hist[0].values[0])}`);
  }

  // ---- 2. real handler wiring --------------------------------------------
  const handlers = {};
  const origLoad = Module._load;
  Module._load = function (req, parent, isMain) {
    if (req === 'electron') return { ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } } };
    if (req.endsWith('database/db') || req.endsWith('database\\db')) return { getDb: () => db };
    if (req.endsWith('utils/guard') || req.endsWith('utils\\guard')) {
      return { deniedFor: () => null, permGate: () => null };
    }
    if (req.endsWith('utils/session') || req.endsWith('utils\\session')) {
      return { getActor: () => ({ id: 1, role: 'owner', name: 'test' }), setActor: () => {}, clearActor: () => {} };
    }
    return origLoad.apply(this, arguments);
  };
  const { registerReportsHandlers } = require('../electron/ipc/reports');
  Module._load = origLoad;
  registerReportsHandlers();

  // ---- 3. margin runs and returns new fields ------------------------------
  const rows = handlers['reports:liquorMargin'](null, '2000-01-01', '2099-12-31');
  check('liquorMargin returns array', Array.isArray(rows), JSON.stringify(rows).slice(0, 200));
  if (Array.isArray(rows) && rows.length) {
    const r = rows[0];
    check('row has total_mrp', 'total_mrp' in r);
    check('row has mrp_margin', 'mrp_margin' in r);
    check('row has avg_cost_per_unit', 'avg_cost_per_unit' in r);
    check('row has avg_sell_per_unit', 'avg_sell_per_unit' in r);
    console.log('  sample row:', JSON.stringify({
      item: r.item_name, units: r.units_sold, revenue: r.revenue,
      cost: r.total_cost, margin: r.total_margin, mrp: r.total_mrp, mrp_margin: r.mrp_margin,
    }));
    const sumMargin = rows.reduce((s, x) => s + (x.total_margin || 0), 0);
    const sumRev = rows.reduce((s, x) => s + (x.revenue || 0), 0);
    const sumCost = rows.reduce((s, x) => s + (x.total_cost || 0), 0);
    console.log(`  totals: revenue=${sumRev.toFixed(2)} cost=${sumCost.toFixed(2)} margin=${sumMargin.toFixed(2)}`);
    // Identity only over rows that HAVE a cost — uncosted rows correctly
    // produce NULL margin (bogus full-margin rows must not slip through).
    const costed = rows.filter((x) => x.total_cost != null);
    const uncosted = rows.filter((x) => x.total_cost == null);
    console.log(`  costed rows=${costed.length} uncosted=${uncosted.length}`);
    const cMargin = costed.reduce((s, x) => s + x.total_margin, 0);
    const cRev = costed.reduce((s, x) => s + x.revenue, 0);
    const cCost = costed.reduce((s, x) => s + x.total_cost, 0);
    check('margin = revenue - cost identity (costed rows)', costed.length === 0 || Math.abs(cMargin - (cRev - cCost)) < 1,
      `${cMargin} vs ${cRev - cCost}`);
    check('uncosted rows have NULL margin (not bogus full margin)',
      uncosted.every((x) => x.total_margin == null));
  }

  // ---- 4. as-of correctness: cost edit AFTER a sale must NOT reprice it ---
  // Find an item with a paid sale, then inject a cost_history row dated after
  // the sale — the margin must stay at the pre-edit cost.
  const saleTarget = db.exec(`
    SELECT ii.id, ii.cost_per_unit, ii.bottle_size_ml
    FROM inventory_items ii
    JOIN menu_items mi ON mi.inventory_item_id = ii.id
    JOIN order_items oi ON oi.menu_item_id = mi.id
    JOIN orders o ON oi.order_id = o.id AND o.status = 'paid'
    JOIN bills b ON b.order_id = o.id AND COALESCE(b.is_voided,0) = 0 AND b.paid_at IS NOT NULL
    WHERE ii.is_liquor = 1 AND ii.cost_per_unit > 0 AND b.paid_at < '2099-01-01'
    LIMIT 1`);
  if (saleTarget[0] && saleTarget[0].values.length) {
    const [itemId, oldCost] = saleTarget[0].values[0];
    const before = handlers['reports:liquorMargin'](null, '2000-01-01', '2099-12-31');
    const rowBefore = before.find((x) => x.inventory_item_id === itemId);
    // Inject a far-future cost change — must not affect any past sale.
    db.run(`INSERT INTO cost_history (inventory_item_id, cost_per_unit, recorded_at, source) VALUES (${itemId}, ${oldCost + 500}, '2099-01-01 00:00:00', 'edit')`);
    db.run(`UPDATE inventory_items SET cost_per_unit = ${oldCost + 500} WHERE id = ${itemId}`);
    const after = handlers['reports:liquorMargin'](null, '2000-01-01', '2099-12-31');
    const rowAfter = after.find((x) => x.inventory_item_id === itemId);
    if (rowBefore && rowAfter) {
      check('future cost change does NOT reprice past sales',
        Math.abs((rowBefore.total_cost || 0) - (rowAfter.total_cost || 0)) < 0.01,
        `before=${rowBefore.total_cost} after=${rowAfter.total_cost}`);
      console.log(`  as-of proof item ${itemId}: cost ${oldCost}→${oldCost + 500} in master, total_cost stays ${rowAfter.total_cost}`);
    } else {
      check('as-of proof rows found', false, `before=${!!rowBefore} after=${!!rowAfter}`);
    }
  } else {
    console.log('  SKIP as-of proof — no sealed liquor sale found in copy');
  }

  // ---- 5. confirmPurchase writes cost_history ------------------------------
  // Build a minimal draft purchase in-memory and confirm it through the real
  // PurchaseService against this db.
  try {
    Module._load = function (req, parent, isMain) {
      if (req === 'electron') return { ipcMain: { handle: () => {} } };
      if (req.endsWith('database/db') || req.endsWith('database\\db')) return { getDb: () => db };
      return origLoad.apply(this, arguments);
    };
    const { PurchaseService } = require('../services/commercial/PurchaseService');
    Module._load = origLoad;
    const svc = new PurchaseService(db);
    const someItem = db.exec('SELECT id, cost_per_unit FROM inventory_items WHERE is_liquor = 1 LIMIT 1')[0].values[0];
    const [invId, prevCost] = someItem;
    db.run(`INSERT INTO purchases (invoice_number, invoice_date, subtotal, total_amount, status, created_at)
            VALUES ('TEST-CH-1', '2026-12-02', 999, 999, 'draft', datetime('now','localtime'))`);
    const pid = db.exec('SELECT MAX(id) FROM purchases')[0].values[0][0];
    db.run(`INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, total_amount)
            VALUES (${pid}, ${invId}, 'test', 1, 'bottles', 999, 999)`);
    const beforeHist = db.exec(`SELECT COUNT(*) c FROM cost_history WHERE inventory_item_id = ${invId}`)[0].values[0][0];
    svc.confirmPurchase(pid);
    const afterHist = db.exec(`SELECT COUNT(*) c FROM cost_history WHERE inventory_item_id = ${invId}`)[0].values[0][0];
    check('confirmPurchase appends cost_history', afterHist === beforeHist + 1, `${beforeHist}→${afterHist}`);
    const newHist = db.exec(`SELECT cost_per_unit, source, purchase_item_id FROM cost_history WHERE inventory_item_id = ${invId} ORDER BY id DESC LIMIT 1`)[0].values[0];
    check('confirm history row has purchase source + rate', newHist[1] === 'purchase' && Math.abs(newHist[0] - 999) < 0.001 && newHist[2] != null,
      JSON.stringify(newHist));
    const masterCost = db.exec(`SELECT cost_per_unit FROM inventory_items WHERE id = ${invId}`)[0].values[0][0];
    check('master cost still overwritten (current design preserved)', Math.abs(masterCost - 999) < 0.001, `cost=${masterCost} prev=${prevCost}`);
  } catch (e) {
    check('confirmPurchase history write', false, e.message);
  }

  // ---- 6. synthetic as-of proof (definitive) ------------------------------
  // Take ANY sold liquor row, give its item two cost eras via cost_history:
  // ₹100 from 2000, ₹300 from a mid-sale date. Sales before the boundary must
  // cost at 100, sales after at 300 — and the weighted total must match
  // hand-computed expectation. This is the core June/₹200 → July/₹220 proof.
  try {
    const anySale = db.exec(`
      SELECT ii.id, ii.bottle_size_ml, mi.id as menu_item_id, mi.peg_size_ml
      FROM inventory_items ii
      JOIN menu_items mi ON mi.inventory_item_id = ii.id
      JOIN order_items oi ON oi.menu_item_id = mi.id
      JOIN orders o ON oi.order_id = o.id AND o.status = 'paid'
      JOIN bills b ON b.order_id = o.id AND COALESCE(b.is_voided,0)=0 AND b.paid_at IS NOT NULL
      WHERE ii.is_liquor = 1 LIMIT 1`);
    if (anySale[0] && anySale[0].values.length) {
      const [itId, sizeMl, menuId, pegMl] = anySale[0].values[0];
      // Sale date distribution for this menu row
      const saleDays = db.exec(`
        SELECT DISTINCT date(b.paid_at) d FROM order_items oi
        JOIN orders o ON oi.order_id=o.id AND o.status='paid'
        JOIN bills b ON b.order_id=o.id AND COALESCE(b.is_voided,0)=0 AND b.paid_at IS NOT NULL
        WHERE oi.menu_item_id = ${menuId} ORDER BY d`)[0].values.map((r) => r[0]);
      console.log(`  proof item ${itId} menu ${menuId} peg=${pegMl} size=${sizeMl} sale days: ${saleDays.join(', ')}`);
      // wipe any existing history for the item, write two eras
      db.run(`DELETE FROM cost_history WHERE inventory_item_id = ${itId}`);
      db.run(`INSERT INTO cost_history (inventory_item_id, cost_per_unit, recorded_at, source) VALUES (${itId}, 100, '2000-01-01 00:00:00', 'baseline')`);
      const boundary = saleDays.length > 1 ? saleDays[Math.floor(saleDays.length / 2)] : null;
      if (boundary) {
        db.run(`INSERT INTO cost_history (inventory_item_id, cost_per_unit, recorded_at, source) VALUES (${itId}, 300, '${boundary} 00:00:00', 'edit')`);
        db.run(`UPDATE inventory_items SET cost_per_unit = 300 WHERE id = ${itId}`);
      }
      // Expected: per sale row, cost era depends on paid_at vs boundary.
      const scale = (pegMl && sizeMl > 0) ? (pegMl / sizeMl) : 1;
      const expRows = db.exec(`
        SELECT COALESCE(b.paid_at, b.billed_at, o.updated_at) ts, oi.quantity
        FROM order_items oi
        JOIN orders o ON oi.order_id=o.id AND o.status='paid'
        JOIN bills b ON b.order_id=o.id AND COALESCE(b.is_voided,0)=0 AND b.paid_at IS NOT NULL
        WHERE oi.menu_item_id = ${menuId}`);
      let expected = 0;
      for (const [ts, qty] of expRows[0].values) {
        const era = (boundary && ts >= boundary) ? 300 : 100;
        expected += qty * era * scale;
      }
      const res = handlers['reports:liquorMargin'](null, '2000-01-01', '2099-12-31');
      const row = res.find((x) => x.inventory_item_id === itId);
      check('synthetic as-of: total_cost matches era-weighted expectation',
        row && row.total_cost != null && Math.abs(row.total_cost - expected) < 0.5,
        `got=${row && row.total_cost} expected=${expected.toFixed(2)}`);
      console.log(`  synthetic proof: total_cost=${row && row.total_cost} expected=${expected.toFixed(2)} (boundary ${boundary}, scale ${scale})`);
      // And: master cost edit to a THIRD value must not move past sales at all.
      if (row) {
        const costBefore = row.total_cost;
        db.run(`UPDATE inventory_items SET cost_per_unit = 99999 WHERE id = ${itId}`);
        db.run(`INSERT INTO cost_history (inventory_item_id, cost_per_unit, recorded_at, source) VALUES (${itId}, 99999, '2099-06-01 00:00:00', 'edit')`);
        const res2 = handlers['reports:liquorMargin'](null, '2000-01-01', '2099-12-31');
        const row2 = res2.find((x) => x.inventory_item_id === itId);
        check('master cost overwrite does NOT reprice past sales',
          row2 && Math.abs(row2.total_cost - costBefore) < 0.01,
          `before=${costBefore} after=${row2 && row2.total_cost}`);
      }
    } else {
      console.log('  SKIP synthetic proof — no liquor sale rows in copy');
    }
  } catch (e) {
    check('synthetic as-of proof', false, e.message);
  }

  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
