// Final verification of hotelbardost-backup_16-11-fixed.db against compare_1.xls.
const fs = require('fs');
const initSqlJs = require('sql.js');
const XLSX = require('xlsx');
const svc = require('../services/excise/ExciseReportService');
const DST = 'C:\\Users\\sachR\\Downloads\\hotelbardost-backup_16-11-fixed.db';
const XLS = 'C:\\Users\\sachR\\Downloads\\compare_1.xls';

function normName(n) { return String(n || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
function sizeOf(n) { const m = String(n || '').match(/(\d{2,4})\s*(ml)?\s*$/i) || String(n || '').match(/(\d{2,4})\s*ml\b/i); return m ? parseInt(m[1], 10) : null; }
function stemOf(n) { return normName(String(n || '').replace(/(\d{2,4})\s*(ml)?\s*$/i, '')); }
const r3 = v => Math.round((Number(v) || 0) * 1000) / 1000;

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DST));
  const q = (s, p = []) => { const st = db.prepare(s); st.bind(p); const r = []; while (st.step()) r.push(st.getAsObject()); st.free(); return r; };

  const items = q('SELECT id,name,bottle_size_ml,is_liquor,store_stock,counter_stock,current_stock FROM inventory_items');
  const byNorm = new Map(); items.forEach(i => byNorm.set(normName(i.name), i));
  const pools = svc.getStockPools(db);
  const poolMap = new Map(pools.map(p => [p.inventory_item_id, p]));

  const wb = XLSX.readFile(XLS);
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' }).slice(1).filter(r => String(r[0] || '').trim());

  let ok = 0; const bad = [];
  for (const r of rows) {
    const it = byNorm.get(normName(r[0]));
    if (!it) continue;
    const sz = Number(it.bottle_size_ml) || sizeOf(r[0]) || 0;
    const counter = r3((Number(r[1]) || 0) + (sz ? (Number(r[2]) || 0) / sz : 0) + (Number(r[5]) || 0));
    const store = r3((Number(r[4]) || 0) + (Number(r[6]) || 0));
    const ntp = r3((Number(r[5]) || 0) + (Number(r[6]) || 0));
    const phys = r3(counter + store);
    const p = poolMap.get(it.id);
    const errs = [];
    if (Math.abs(it.store_stock - store) > 0.005) errs.push(`store ${it.store_stock}!=${store}`);
    if (Math.abs(it.counter_stock - counter) > 0.005) errs.push(`counter ${it.counter_stock}!=${counter}`);
    if (Math.abs(it.current_stock - phys) > 0.005) errs.push(`phys ${it.current_stock}!=${phys}`);
    if (Number(it.is_liquor) === 1 && p && Math.abs(p.non_tp - ntp) > 0.005) errs.push(`ntp ${p.non_tp}!=${ntp}`);
    if (errs.length) bad.push({ name: it.name, errs }); else ok++;
  }

  const neg = q('SELECT COUNT(*) n FROM inventory_items WHERE store_stock<-0.001 OR counter_stock<-0.001')[0].n;
  const mir = q('SELECT ABS(SUM(current_stock-(store_stock+counter_stock))) d FROM inventory_items')[0].d;
  const tot = q('SELECT ROUND(SUM(store_stock),1) s, ROUND(SUM(counter_stock),1) c, ROUND(SUM(current_stock),1) t FROM inventory_items WHERE is_liquor=1')[0];
  const poolTot = pools.reduce((a, p) => ({ tp: a.tp + p.tp, ntp: a.ntp + p.non_tp }), { tp: 0, ntp: 0 });
  const movs17 = q("SELECT COUNT(*) n FROM stock_movements WHERE date(created_at)>='2026-11-17'")[0].n;

  // 17-Nov opening sanity: physical closing of 16-Nov should equal the count for 3 spot items
  const ds = svc.buildExciseDataset(db);
  const spot = ['Budweiser Magnum 650', 'Tuborg Strong 650', 'Xclamation Whisky 750'];
  const spotOut = [];
  for (const nm of spot) {
    const it = items.find(i => normName(i.name) === normName(nm));
    if (!it) continue;
    const c16 = svc.closingAt(ds, ds.itemMap.get(it.id), '2026-11-16');
    const c17 = svc.closingAt(ds, ds.itemMap.get(it.id), '2026-11-17');
    spotOut.push({ name: nm, closing16: r3(c16), closing17: r3(c17), live: it.current_stock });
  }

  console.log('rows verified OK:', ok, '/', rows.length, '| mismatches:', bad.length);
  bad.slice(0, 15).forEach(b => console.log(' ', b.name, b.errs.join(', ')));
  console.log('negatives:', neg, '| mirror drift:', mir);
  console.log('liquor totals:', JSON.stringify(tot), '| pools tp/ntp:', r3(poolTot.tp), '/', r3(poolTot.ntp));
  console.log('movements stamped >=17-Nov:', movs17);
  console.log('spot closing 16/17 vs live:', JSON.stringify(spotOut));
})().catch(e => { console.error(e); process.exit(1); });
