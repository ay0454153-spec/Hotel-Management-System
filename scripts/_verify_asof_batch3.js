// Read-only verification batch 3: inventoryValue as-of replay, foodMargin
// as-of costing, kitchen stock summary — IN-MEMORY COPY of sarovar DB only.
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
    return origLoad.call(this, req, parent, isMain);
  };
  require('../electron/ipc/reports').registerReportsHandlers();
  Module._load = origLoad;

  // ---- 1. inventoryValue: today == live, as-of replay correct ----
  const invToday = handlers['reports:inventoryValue'](null, undefined);
  check('inventoryValue today returns items', invToday && Array.isArray(invToday.items) && invToday.items.length > 10);
  // Live consistency: no-date valuation stock == inventory_items.current_stock
  const liveRows = db.exec('SELECT name, current_stock FROM inventory_items')[0].values;
  const liveMap = new Map(liveRows.map(([n, s]) => [n, Number(s) || 0]));
  let liveMatch = 0, liveTotal = 0;
  for (const it of invToday.items) {
    if (!liveMap.has(it.name)) continue;
    liveTotal++;
    if (Math.abs(liveMap.get(it.name) - it.current_stock) < 0.001) liveMatch++;
  }
  check('no-date valuation stock == live current_stock', liveMatch === liveTotal, `${liveMatch}/${liveTotal}`);
  // As-of past date: pick a date BEFORE the first movement — stock then should
  // be ≤ today for items whose movements are net-positive... simpler structural
  // check: as-of 2000 (before any movement) => stock = current − netAllMovements.
  const inv2000 = handlers['reports:inventoryValue'](null, '2000-01-01');
  check('as-of 2000 returns as_of echo', inv2000.as_of === '2000-01-01');
  // structural replay proof on one item: compute expected net movement in SQL
  const mvCheck = db.exec(`
    SELECT inventory_item_id,
      SUM(CASE WHEN movement_type='in' THEN quantity WHEN movement_type='out' THEN -quantity ELSE 0 END) net
    FROM stock_movements
    WHERE COALESCE(is_reversal,0)=0
      AND id NOT IN (SELECT related_movement_id FROM stock_movements WHERE is_reversal=1 AND related_movement_id IS NOT NULL)
      AND movement_type IN ('in','out')
    GROUP BY inventory_item_id LIMIT 1`);
  if (mvCheck[0].values.length) {
    const [itemId, net] = mvCheck[0].values[0];
    const nameRow = db.exec(`SELECT name, current_stock FROM inventory_items WHERE id = ${itemId}`)[0].values[0];
    const item2000 = inv2000.items.find((x) => x.name === nameRow[0]);
    const expected = (Number(nameRow[1]) || 0) - net;
    check('as-of replay matches hand-computed net-movement expectation',
      item2000 && Math.abs(item2000.current_stock - expected) < 0.01,
      `item ${nameRow[0]}: got=${item2000 && item2000.current_stock} expected=${expected}`);
  }
  // Cost as-of: baseline rows at 2000 mean as-of 2001 cost == baseline cost
  const histItem = db.exec("SELECT inventory_item_id, cost_per_unit FROM cost_history WHERE recorded_at LIKE '2000-%' LIMIT 1");
  if (histItem[0] && histItem[0].values.length) {
    const [hi, hc] = histItem[0].values[0];
    const nm = db.exec(`SELECT name FROM inventory_items WHERE id = ${hi}`)[0].values[0][0];
    const inv2001 = handlers['reports:inventoryValue'](null, '2001-06-01');
    const it = inv2001.items.find((x) => x.name === nm);
    check('as-of cost resolves from cost_history era',
      it && Math.abs(it.cost_per_unit - hc) < 0.001,
      `${nm}: got=${it && it.cost_per_unit} expected=${hc}`);
  }

  // ---- 2. foodMargin: shape + as-of proof ----
  const fm = handlers['reports:foodMargin'](null, '2000-01-01', '2099-12-31');
  check('foodMargin returns array', Array.isArray(fm));
  console.log(`  foodMargin rows: ${fm.length}`);
  if (fm.length) {
    const r0 = fm[0];
    for (const k of ['units_sold', 'revenue', 'total_cost', 'total_margin', 'cost_src', 'unit_cost']) {
      check(`foodMargin row has ${k}`, r0[k] !== undefined);
    }
    console.log('  sample:', JSON.stringify({ item: r0.item_name, units: r0.units_sold, rev: r0.revenue, cost: r0.total_cost, margin: r0.total_margin, src: r0.cost_src }));
    // Identity on costed rows
    const costed = fm.filter((x) => x.total_cost != null);
    check('food margin identity: margin = revenue − cost',
      costed.every((x) => Math.abs((x.revenue - x.total_cost) - x.total_margin) < 0.5));
    // As-of proof: pick a costed row whose item has a direct inventory link,
    // inject far-future cost change on the link → past margin must not move.
    const direct = costed.find((x) => x.cost_src === 'stock' && x.inventory_item_id);
    if (direct) {
      const before = direct.total_margin;
      db.run(`INSERT INTO cost_history (inventory_item_id, cost_per_unit, recorded_at, source) VALUES (${direct.inventory_item_id}, 88888, '2099-06-01 00:00:00', 'edit')`);
      db.run(`UPDATE inventory_items SET cost_per_unit = 88888 WHERE id = ${direct.inventory_item_id}`);
      const fm2 = handlers['reports:foodMargin'](null, '2000-01-01', '2099-12-31');
      const after = fm2.find((x) => x.menu_item_id === direct.menu_item_id);
      check('foodMargin: master cost overwrite does NOT reprice past sales',
        after && Math.abs(after.total_margin - before) < 0.01,
        `before=${before} after=${after && after.total_margin}`);
    } else {
      console.log('  (no direct-link costed food row — as-of overwrite proof skipped, recipe path uses same costAsOf)');
    }
  } else {
    console.log('  (no food sales in copy — foodMargin shape checks skipped)');
  }

  // ---- 3. kitchen stock summary ----
  const kit = handlers['reports:stockSummary'](null, '2000-01-01', '2099-12-31', 'kitchen');
  check('kitchen scope returns array', Array.isArray(kit));
  console.log(`  kitchen rows: ${kit.length}`);
  if (kit.length) {
    const unbalanced = kit.filter((r) => {
      const lhs = r.opening + r.receipts + r.returns - r.sales - r.breakage - r.other_out + r.adjustments;
      return Math.abs(lhs - r.closing) > 0.01;
    });
    check('kitchen rows balance (residual honest)', unbalanced.length === 0, `${unbalanced.length} unbalanced`);
    // closing at 2099 == live current_stock
    const curK = db.exec('SELECT id, current_stock FROM inventory_items WHERE COALESCE(is_liquor,0)=0')[0].values;
    const curKMap = new Map(curK.map(([id, s]) => [id, Number(s) || 0]));
    let kMatch = 0, kTotal = 0;
    for (const r of kit) {
      if (!curKMap.has(r.inventory_item_id)) continue;
      kTotal++;
      if (Math.abs(curKMap.get(r.inventory_item_id) - r.closing) < 0.01) kMatch++;
    }
    check('kitchen closing == live current_stock at range end', kMatch === kTotal, `${kMatch}/${kTotal}`);
    check('kitchen rows carry unit not bottle size', kit.every((r) => r.bottle_size_ml == null && r.unit !== undefined));
  } else {
    console.log('  (no kitchen stock activity in copy — scope wiring proven by array return)');
  }
  // liquor scope unchanged (regression)
  const liq = handlers['reports:stockSummary'](null, '2000-01-01', '2099-12-31', 'bar');
  check('bar scope still returns rows', Array.isArray(liq) && liq.length > 10, `got ${Array.isArray(liq) ? liq.length : 'err'}`);

  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
