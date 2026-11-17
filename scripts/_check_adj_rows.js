// Verify Adjustment (loose ml) handling on the stocked DB
const fs = require('fs');
const init = require('sql.js');
const MATCH = require('./_match_deepali_csv2_out.json');
const OVERRIDES = { 21: 'create', 84: 660, 97: 'create', 105: 'create', 137: 660, 154: 'create', 155: 'create', 156: 'create', 157: 'create' };
const createIds = [665, 666, 667, 668, 669, 670, 671];
const createRows = Object.entries(OVERRIDES).filter(([, v]) => v === 'create').map(([i]) => +i);
const createRowToId = new Map(createRows.map((ri, k) => [ri, createIds[k]]));

init().then(SQL => {
  const db = new SQL.Database(fs.readFileSync('C:/Users/sachR/Downloads/hotelbardost-backup-1794905287062-stocked.db'));
  const all = (s, p) => { const st = db.prepare(s); if (p) st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o; };
  const inv = new Map(all('SELECT id,name,store_stock,counter_stock FROM inventory_items').map(r => [r.id, r]));

  // merge per-inv: rows sharing an inv sum their adj
  const perInv = new Map();
  MATCH.rows.forEach((r, i) => {
    const invId = OVERRIDES[i] !== undefined ? (OVERRIDES[i] === 'create' ? createRowToId.get(i) : OVERRIDES[i]) : (r.invIds.length === 1 ? r.invIds[0] : null);
    if (!invId) return;
    if (!perInv.has(invId)) perInv.set(invId, { tpC: 0, ntpC: 0, adjMl: 0, sizeMl: r.sizeMl, brands: [] });
    const t = perInv.get(invId);
    t.tpC += r.tpC; t.ntpC += r.ntpC; t.adjMl += r.adj; t.brands.push(r.brand);
  });

  console.log('--- rows with Adjustment > 0 ---');
  let bad = 0;
  for (const [id, t] of perInv) {
    if (!t.adjMl) continue;
    const loose = t.adjMl / t.sizeMl;
    const eCounter = t.tpC + t.ntpC + loose;
    const it = inv.get(id);
    const ok = Math.abs(it.counter_stock - eCounter) < 0.001;
    if (!ok) bad++;
    console.log(`${ok ? 'OK ' : 'BAD'} inv ${id} ${it.name} | sealed tpC=${t.tpC} ntpC=${t.ntpC} + loose ${t.adjMl}ml (${loose.toFixed(3)} btl) => counter ${it.counter_stock} (exp ${eCounter.toFixed(3)})`);
  }
  console.log(`\nadj rows checked, mismatches: ${bad}`);
});
