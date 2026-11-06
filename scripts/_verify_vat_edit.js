// End-to-end verify of the new VAT repricing path: runs the REAL
// reports:vat handler (billed raw) on a prod copy, then replicates the
// VatPanel client math — brand grouping, latest-MRP, billed/mrp/mrpplus
// basis, add-on deltas and per-brand overrides — and asserts every total.
const path = require('path');
const Module = require('module');
const { loadProdCopy } = require('../tests/db-helpers');
const { runMigrations } = require('../database/db');

let pass = 0, fail = 0;
const ok = (cond, label, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${label} ${extra}`); }
  else { fail++; console.log(`  FAIL ${label} ${extra}`); }
};
const near = (a, b, t = 0.02) => Math.abs(a - b) <= t;

// ---- exact replica of the panel's client math (panels.jsx VatPanel) ----
function group(rows) {
  const map = new Map();
  for (const r of rows) {
    const key = `${r.inventory_item_id || r.item_name}::${r.sealed ? 'b' : 'p'}`;
    let g = map.get(key);
    if (!g) {
      g = { key, item_name: r.item_name, vat_class: r.vat_class, vat_rate: r.vat_rate,
            sealed: r.sealed, mrp: 0, qty: 0, billed: 0, partial: 0, unclassified: 0, mrp_missing: 0 };
      map.set(key, g);
    }
    g.qty += Number(r.qty) || 0;
    g.billed += Number(r.sale_price) || 0;
    if (r.partial) g.partial = 1;
    if (r.unclassified) g.unclassified = 1;
    if (r.mrp_missing) g.mrp_missing = 1;
    const at = r.sold_at || '';
    if (Number(r.mrp) > 0 && at >= (g.mrpAt || '')) { g.mrp = Number(r.mrp); g.mrpAt = at; }
  }
  return [...map.values()];
}
function price(groups, basis, addon = 10, overrides = {}) {
  return groups.map((g) => {
    const billedUnit = g.qty > 0 ? g.billed / g.qty : 0;
    let unit = billedUnit, src = 'billed';
    const markupOk = g.vat_class === 'IMFL' || g.vat_class === 'Country Liquor';
    if (g.sealed === 1 && g.mrp > 0 && basis !== 'billed') {
      unit = basis === 'mrp' ? g.mrp : g.mrp + (markupOk ? addon : 0);
      src = basis === 'mrp' || !markupOk ? 'MRP' : `MRP+₹${addon}`;
    }
    const ov = overrides[g.key];
    if (ov != null && ov > 0) { unit = ov; src = 'edited'; }
    const sale = unit * g.qty;
    const vat = sale * g.vat_rate / (100 + g.vat_rate);
    return { ...g, unit, src, sale, taxable: sale - vat, vat_amount: vat };
  });
}
const sum = (rows) => rows.reduce((a, r) => ({ sale: a.sale + r.sale, vat: a.vat + r.vat_amount }), { sale: 0, vat: 0 });

(async () => {
  const db = await loadProdCopy(
    path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db'));
  runMigrations(db);

  const handlers = {};
  const origLoad = Module._load;
  Module._load = function (req, parent, isMain) {
    if (req === 'electron') return { ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } } };
    if (req.endsWith('database/db') || req.endsWith('database\\db')) return { getDb: () => db };
    return origLoad.apply(this, arguments);
  };
  const { registerReportsHandlers } = require('../electron/ipc/reports');
  Module._load = origLoad;
  registerReportsHandlers();

  const start = '2000-01-01', end = '2099-12-31';
  const res = handlers['reports:vat'](null, start, end, 'billed');
  const raw = res.rows;
  console.log(`raw billed lines: ${raw.length}, warnings=${JSON.stringify(res.warnings)}`);

  console.log('\n[1] backend row shape');
  ok(raw.length === 0 || raw.every((r) => 'inventory_item_id' in r && 'sold_at' in r),
    'rows carry inventory_item_id + sold_at');
  ok(raw.every((r) => r.basis === 'billed'), 'billed fetch marks every line billed');

  console.log('\n[2] brand grouping');
  const g = group(raw);
  ok(g.length <= raw.length, 'grouped brands <= raw lines', `(${g.length} vs ${raw.length})`);
  ok(near(g.reduce((a, x) => a + x.qty, 0), raw.reduce((a, r) => a + r.qty, 0), 0.001),
    'TP qty conserved through grouping');
  ok(near(g.reduce((a, x) => a + x.billed, 0), raw.reduce((a, r) => a + r.sale_price, 0), 0.01),
    'billed sale conserved through grouping');

  console.log('\n[3] billed basis — client total must match backend exactly');
  const pBilled = price(g, 'billed');
  const backSale = raw.reduce((a, r) => a + r.sale_price, 0);
  ok(near(sum(pBilled).sale, backSale, 0.05), 'billed client sale == backend sale',
    `(${sum(pBilled).sale.toFixed(2)} vs ${backSale.toFixed(2)})`);

  console.log('\n[4] MRP basis — sealed rows price at fetched MRP, pours stay billed');
  const pMrp = price(g, 'mrp');
  const sealedMrp = pMrp.filter((r) => r.sealed === 1 && r.mrp > 0);
  const pours = pMrp.filter((r) => r.sealed !== 1);
  ok(sealedMrp.every((r) => near(r.unit, r.mrp)), 'sealed unit == MRP', `(${sealedMrp.length} rows)`);
  ok(sealedMrp.every((r) => near(r.sale, r.mrp * r.qty)), 'sealed sale == MRP × qty');
  ok(pours.every((r) => r.src === 'billed'), 'pours stay billed', `(${pours.length} rows)`);
  const backendMrp = handlers['reports:vat'](null, start, end, 'mrp');
  // Backend 'mrp' mode = flat MRP + permitted markup (₹10 spirits/country).
  // Its client equivalent is mrpplus@10 — flat client MRP is a NEW basis.
  const p10 = price(g, 'mrpplus', 10);
  ok(near(sum(p10).sale, backendMrp.rows.reduce((a, r) => a + r.sale_price, 0), 0.05),
    'client MRP+10 sale ≈ backend mrp-mode sale',
    `(${sum(p10).sale.toFixed(2)} vs ${backendMrp.rows.reduce((a, r) => a + r.sale_price, 0).toFixed(2)})`);

  console.log('\n[5] MRP+₹N — add-on moves sale by exactly N × sealed TP qty');
  const p20 = price(g, 'mrpplus', 20);
  const markupQty = sealedMrp
    .filter((r) => r.vat_class === 'IMFL' || r.vat_class === 'Country Liquor')
    .reduce((a, r) => a + r.qty, 0);
  const delta = sum(p20).sale - sum(p10).sale;
  ok(near(delta, 10 * markupQty), 'MRP+20 vs MRP+10 delta == 10 × IMFL/CL sealed qty',
    `(${delta.toFixed(2)} vs ${(10 * markupQty).toFixed(2)})`);
  ok(markupQty > 0 || raw.length === 0, 'markup-eligible sealed TP qty present', `(${markupQty})`);

  console.log('\n[6] per-brand override — sale = typed price × qty, VAT follows');
  const target = pMrp.find((r) => r.qty > 0);
  if (target) {
    const ov = { [target.key]: 9999 };
    const pOv = price(g, 'mrpplus', 10, ov);
    const row = pOv.find((r) => r.key === target.key);
    ok(row.src === 'edited' && near(row.unit, 9999), 'override unit sticks', `(${target.item_name})`);
    ok(near(row.sale, 9999 * row.qty) && near(row.vat_amount, row.sale * row.vat_rate / (100 + row.vat_rate)),
      'sale + VAT recompute from override');
    const others = pOv.filter((r) => r.key !== target.key);
    ok(near(sum(others).sale, sum(p10).sale - target.sale, 0.01), 'other brands untouched');
  } else ok(false, 'found a row with qty>0 to override');

  console.log('\n[7] as-of MRP — future mrp_history edit must not reprice old sale');
  const t = db.exec(`SELECT ii.id, ii.mrp, bi.item_name_snapshot FROM inventory_items ii
    JOIN bill_items bi ON bi.inventory_item_id = ii.id AND bi.peg_size_ml IS NULL
    JOIN bills b ON b.id = bi.bill_id
    WHERE ii.mrp IS NOT NULL AND b.paid_at IS NOT NULL LIMIT 1`);
  if (t[0].values.length) {
    const [itemId, oldMrp] = t[0].values[0];
    db.run(`INSERT INTO mrp_history (inventory_item_id, mrp, recorded_at, source)
            VALUES (?, ?, '2099-01-01 00:00:00', 'edit')`, [itemId, (oldMrp || 0) + 50]);
    const res2 = handlers['reports:vat'](null, start, end, 'billed');
    const g2 = group(res2.rows);
    const gr = g2.find((x) => String(x.key).startsWith(`${itemId}::`));
    // Group takes the LATEST sold_at's MRP — the 2099 edit is after every
    // sale, so latest sale's resolved mrp still equals oldMrp.
    ok(gr && near(gr.mrp, oldMrp), 'latest-sale MRP ignores future edit',
      `(resolved ${gr?.mrp}, expect ${oldMrp})`);
    db.run(`DELETE FROM mrp_history WHERE source='edit'`);
  } else ok(false, 'sealed MRP sale exists for as-of check');

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
