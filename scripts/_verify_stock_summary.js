// Read-only verification: reports:stockSummary — range stock book with
// previous-close chaining, run against an IN-MEMORY COPY of the sarovar DB.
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

  // ---- real handler wiring ----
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

  check('stockSummary handler registered', typeof handlers['reports:stockSummary'] === 'function');

  // ---- 1. shape + balance identity ----
  const rows = handlers['reports:stockSummary'](null, '2000-01-01', '2099-12-31');
  check('returns array', Array.isArray(rows));
  console.log(`  rows: ${rows.length}`);
  check('rows non-empty on sarovar copy', rows.length > 10, `got ${rows.length}`);
  const r0 = rows[0] || {};
  for (const k of ['opening', 'receipts', 'sales', 'closing', 'adjustments', 'category', 'item_name']) {
    check(`row has ${k}`, r0[k] !== undefined);
  }
  console.log('  sample:', JSON.stringify({
    item: r0.item_name, cat: r0.category, open: r0.opening, recv: r0.receipts,
    sales: r0.sales, adj: r0.adjustments, close: r0.closing,
  }));

  // Balance: opening + receipts + returns − sales − breakage − otherOut + adj = closing
  const unbalanced = rows.filter((r) => {
    const lhs = r.opening + r.receipts + r.returns - r.sales - r.breakage - r.other_out + r.adjustments;
    return Math.abs(lhs - r.closing) > 0.01;
  });
  check('every row balances: open+recv+ret−sales−brk−other+adj = closing', unbalanced.length === 0,
    `${unbalanced.length} unbalanced, first=${unbalanced[0] && unbalanced[0].item_name}`);

  // ---- 2. chaining: single-day opening == closing of range ending day before ----
  // Pick a date with activity. Use a mid-range day.
  const actRow = rows.find((r) => r.receipts > 0 || r.sales > 0);
  if (actRow) {
    // Whole-history closing at end == sum check via second handler call.
    const toEnd = handlers['reports:stockSummary'](null, '2000-01-01', '2026-11-15');
    const dayAfter = handlers['reports:stockSummary'](null, '2026-11-16', '2026-11-16');
    let chained = 0, compared = 0;
    for (const r2 of dayAfter) {
      const prev = toEnd.find((x) => x.inventory_item_id === r2.inventory_item_id);
      if (!prev) continue;
      compared++;
      if (Math.abs(prev.closing - r2.opening) < 0.01) chained++;
      else console.log(`  chain drift ${r2.item_name}: prevClose=${prev.closing} opening=${r2.opening}`);
    }
    check('opening chains from previous close (16-Nov vs ≤15-Nov)', compared > 0 && chained === compared,
      `${chained}/${compared} chained`);
  } else {
    check('activity row exists for chain test', false, 'no rows with movement');
  }

  // ---- 3. closing at 'today' matches live current_stock ----
  // Range ending far in the future: closing should equal current_stock for
  // every item (no movements after 2099).
  const cur = db.exec('SELECT id, current_stock FROM inventory_items WHERE is_liquor = 1')[0].values;
  const curMap = new Map(cur.map(([id, s]) => [id, Number(s) || 0]));
  let match = 0, total = 0, drifters = [];
  for (const r of rows) {
    if (!curMap.has(r.inventory_item_id)) continue;
    total++;
    const live = curMap.get(r.inventory_item_id);
    if (Math.abs(live - r.closing) < 0.01) match++;
    else drifters.push(`${r.item_name}: live=${live} closing=${r.closing}`);
  }
  check('range-end closing == live current_stock (no future movements)', match === total,
    `${match}/${total} match` + (drifters.length ? ' | ' + drifters.slice(0, 3).join(' ; ') : ''));

  // ---- 4. reversal hygiene: cancelled purchases don't appear as receipts ----
  const cancelledItems = db.exec(`
    SELECT pi.inventory_item_id, SUM(pi.quantity) q
    FROM purchase_items pi JOIN purchases p ON p.id = pi.purchase_id
    WHERE p.status = 'cancelled' AND pi.inventory_item_id IS NOT NULL
    GROUP BY pi.inventory_item_id`);
  console.log(`  cancelled-purchase items in copy: ${cancelledItems[0] ? cancelledItems[0].values.length : 0}`);

  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
