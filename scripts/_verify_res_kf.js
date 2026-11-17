const fs = require('fs');
const init = require('sql.js');
const { getStockPools } = require('../services/excise/ExciseReportService');
init().then(SQL => {
  const db = new SQL.Database(fs.readFileSync('C:/Users/sachR/Downloads/hotelbardost-backup-1794905287062-stocked.db'));
  const all = (s, p) => { const st = db.prepare(s); if (p) st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o; };
  const pools = new Map(getStockPools(db).map(p => [p.inventory_item_id, p]));

  const checks = [
    { id: 599, eStore: 0, eCounter: 4, eTp: 4, label: 'Blenders Pride 180 (Res split out)' },
    { id: 672, eStore: 0, eCounter: 3, eTp: 3, label: 'Blenders Pride Reserve 180 (NEW)' },
    { id: 673, eStore: 0, eCounter: 0, eTp: 0, label: 'Kingfisher Mild 500 (NEW)' },
  ];
  let bad = 0;
  for (const c of checks) {
    const it = all('SELECT name,store_stock,counter_stock,current_stock FROM inventory_items WHERE id=?', [c.id])[0];
    const p = pools.get(c.id) || {};
    const tp = p.tp ?? (p.physical - (p.non_tp || 0));
    const ok = it && it.store_stock === c.eStore && it.counter_stock === c.eCounter && it.current_stock === c.eStore + c.eCounter && Math.abs(tp - c.eTp) < 0.01;
    if (!ok) bad++;
    console.log(`${ok ? 'OK ' : 'BAD'} ${c.id} ${it?.name}: store=${it?.store_stock} counter=${it?.counter_stock} current=${it?.current_stock} poolTP=${tp} (${c.label})`);
  }
  const neg = all('SELECT COUNT(*) c FROM inventory_items WHERE store_stock<0 OR counter_stock<0')[0].c;
  const drift = all('SELECT COUNT(*) c FROM inventory_items WHERE ABS(current_stock-(store_stock+counter_stock))>0.001')[0].c;
  const t = all('SELECT ROUND(SUM(store_stock),2) s, ROUND(SUM(counter_stock),2) c FROM inventory_items WHERE is_liquor=1')[0];
  console.log(`negatives=${neg} drift=${drift} liquor totals store=${t.s} counter=${t.c}`);
  const m599 = all("SELECT id,quantity,reason,notes FROM stock_movements WHERE inventory_item_id IN (599,672) AND created_at='2026-11-16 23:59:59'");
  m599.forEach(r => console.log('  mov', JSON.stringify(r)));
});
