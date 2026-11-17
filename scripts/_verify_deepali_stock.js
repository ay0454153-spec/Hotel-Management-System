// scripts/_verify_deepali_stock.js — verify the stocked DB against the CSV expectations.
const fs = require('fs');
const init = require('sql.js');
const MATCH = require('./_match_deepali_csv2_out.json');
const { getStockPools } = require('../services/excise/ExciseReportService');

const DB = 'C:\\Users\\sachR\\Downloads\\hotelbardost-backup-1794905287062-stocked.db';
const OVERRIDES = { 21: 'create', 84: 660, 97: 'create', 105: 'create', 137: 660, 154: 'create', 155: 'create', 156: 'create', 157: 'create' };

init().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB));
  const all = (s, p) => { const st = db.prepare(s); if (p) st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o; };

  // expected per-inv from CSV (recomputed, same logic as apply)
  const exp = new Map();
  const CREATED = { 665: 'Bullet Strong 500ml', 666: 'Oaksmith Red 180ml pet', 667: 'Romanov Orange 180ml', 668: 'Sahyadri Gold 180ml', 669: 'Brown Man 180ml', 670: 'Orange City 180ml', 671: 'Orange City  Jamun 180ml' };
  const createRows = Object.entries(OVERRIDES).filter(([, v]) => v === 'create').map(([i]) => +i);
  const createIds = [665, 666, 667, 668, 669, 670, 671];
  const createRowToId = new Map(createRows.map((ri, k) => [ri, createIds[k]]));
  MATCH.rows.forEach((r, i) => {
    let invId = OVERRIDES[i] !== undefined ? (OVERRIDES[i] === 'create' ? createRowToId.get(i) : OVERRIDES[i]) : (r.invIds.length === 1 ? r.invIds[0] : null);
    if (!invId) throw new Error('unresolved row ' + i);
    if (!exp.has(invId)) exp.set(invId, { tpC: 0, tpG: 0, ntpC: 0, ntpG: 0, adjMl: 0, sizeMl: r.sizeMl });
    const t = exp.get(invId);
    t.tpC += r.tpC; t.tpG += r.tpG; t.ntpC += r.ntpC; t.ntpG += r.ntpG; t.adjMl += r.adj;
  });

  const inv = new Map(all('SELECT id,name,store_stock,counter_stock,current_stock FROM inventory_items').map(r => [r.id, r]));
  const EPS = 0.001;
  let fail = 0, checked = 0;
  for (const [id, t] of exp) {
    const loose = t.sizeMl ? t.adjMl / t.sizeMl : 0;
    const eCounter = t.tpC + t.ntpC + loose;
    const eStore = t.tpG + t.ntpG;
    const it = inv.get(id);
    if (!it) { console.log(`MISSING inv ${id}`); fail++; continue; }
    checked++;
    if (Math.abs(it.counter_stock - eCounter) > EPS || Math.abs(it.store_stock - eStore) > EPS || Math.abs(it.current_stock - (eCounter + eStore)) > EPS) {
      fail++;
      console.log(`MISMATCH ${id} ${it.name}: exp store=${eStore.toFixed(3)} counter=${eCounter.toFixed(3)} got store=${it.store_stock} counter=${it.counter_stock} current=${it.current_stock}`);
    }
  }
  console.log(`stock check: ${checked}/${exp.size} items exact, ${fail} mismatches`);

  // liquor items NOT in csv should be zero
  const leftover = all(`SELECT id,name,store_stock,counter_stock FROM inventory_items WHERE is_liquor=1 AND (store_stock!=0 OR counter_stock!=0) AND id NOT IN (${[...exp.keys()].join(',')})`);
  console.log(`non-csv liquor items with stock: ${leftover.length}`); leftover.forEach(r => console.log('  !', r.id, r.name, r.store_stock, r.counter_stock));

  // mirror drift
  const drift = all('SELECT COUNT(*) c FROM inventory_items WHERE ABS(current_stock-(store_stock+counter_stock))>0.001');
  console.log('mirror drift rows:', drift[0].c);
  const neg = all('SELECT COUNT(*) c FROM inventory_items WHERE store_stock<0 OR counter_stock<0');
  console.log('negative rows:', neg[0].c);

  // pools
  const pools = getStockPools(db);
  const poolMap = new Map((Array.isArray(pools) ? pools : [...pools.values()]).map(p => [p.inventory_item_id, p]));
  let pfail = 0, pchecked = 0;
  for (const [id, t] of exp) {
    const loose = t.sizeMl ? t.adjMl / t.sizeMl : 0;
    const eTp = t.tpC + t.tpG + loose, eNtp = t.ntpC + t.ntpG;
    const phys = eTp + eNtp;
    if (phys === 0) continue;
    const p = poolMap.get(id);
    pchecked++;
    if (!p) { console.log(`NO POOL ${id}`); pfail++; continue; }
    const tpOk = Math.abs((p.tp ?? (p.physical - (p.non_tp || 0))) - eTp) < 0.01;
    const ntpOk = Math.abs((p.non_tp ?? 0) - eNtp) < 0.01;
    if (!tpOk || !ntpOk) { pfail++; console.log(`POOL MISMATCH ${id} ${inv.get(id)?.name}: exp tp=${eTp.toFixed(3)} ntp=${eNtp.toFixed(3)} got physical=${p.physical} tp=${p.tp} ntp=${p.non_tp}`); }
  }
  console.log(`pool check: ${pchecked} items, ${pfail} mismatches`);

  // totals
  const t = all(`SELECT ROUND(SUM(store_stock),2) s, ROUND(SUM(counter_stock),2) c, ROUND(SUM(current_stock),2) cur FROM inventory_items WHERE is_liquor=1`)[0];
  console.log(`liquor totals: store=${t.s} counter=${t.c} current=${t.cur}`);
  const pm = all(`SELECT ROUND(SUM(CASE WHEN reason IN ('manual_ntp_in','stock_set_ntp') AND created_at='2026-11-16 23:59:59' THEN quantity ELSE 0 END),3) ntp_set, COUNT(*) FROM stock_movements WHERE created_at='2026-11-16 23:59:59'`)[0];
  console.log(`stamped movements: ${pm[Object.keys(pm).pop()||'COUNT(*)']} total`);

  // new items check
  const newItems = all('SELECT i.id,i.name,i.category,i.bottle_size_ml,i.excise_class,i.origin,mi.id mid,mi.price,mi.is_available FROM inventory_items i LEFT JOIN menu_items mi ON mi.inventory_item_id=i.id WHERE i.id>=665');
  console.log('new items:'); newItems.forEach(r => console.log('  ', JSON.stringify(r)));
  const reg = all('SELECT COUNT(*) c FROM daily_register_items WHERE inventory_item_id>=665');
  console.log('new register rows:', reg[0].c);
});
