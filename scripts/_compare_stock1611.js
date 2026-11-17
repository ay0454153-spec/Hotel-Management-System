// Compare compare_1.xls physical count vs hotelbardost-backup_16-11.db live stock + pools.
// Read-only. Output: scripts/_compare_stock1611_out.json
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const XLSX = require('xlsx');
const svc = require('../services/excise/ExciseReportService');

const DBP = 'C:\\Users\\sachR\\Downloads\\hotelbardost-backup_16-11.db';
const XLS = 'C:\\Users\\sachR\\Downloads\\compare_1.xls';

// normalize: lowercase, keep alnum; extract trailing size number
function normName(n) {
  return String(n || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}
function sizeOf(n) {
  const m = String(n || '').match(/(\d{2,4})\s*(ml)?\s*$/i)
        || String(n || '').match(/(\d{2,4})\s*ml\b/i);
  return m ? parseInt(m[1], 10) : null;
}
function stemOf(n) {
  return normName(String(n || '').replace(/(\d{2,4})\s*(ml)?\s*$/i, ''));
}

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DBP));
  const q = (sql, p = []) => { const s = db.prepare(sql); s.bind(p); const r = []; while (s.step()) r.push(s.getAsObject()); s.free(); return r; };

  const items = q(`SELECT id,name,category,bottle_size_ml,unit,is_liquor,store_stock,counter_stock,current_stock FROM inventory_items`);
  const pools = svc.getStockPools ? svc.getStockPools(db) : {};
  const poolOf = (id) => pools[id] || pools[String(id)] || null;

  // index DB items
  const byNorm = new Map(); // normName -> item
  const byStemSize = new Map(); // stem|size -> [items]
  for (const it of items) {
    byNorm.set(normName(it.name), it);
    const k = stemOf(it.name) + '|' + (it.bottle_size_ml || sizeOf(it.name) || '');
    if (!byStemSize.has(k)) byStemSize.set(k, []);
    byStemSize.get(k).push(it);
  }

  const wb = XLSX.readFile(XLS);
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
  const data = rows.slice(1).filter(r => String(r[0] || '').trim());

  const report = { matched: [], unmatchedXls: [], dbOnlyLiquor: [], summary: {} };
  const usedIds = new Set();

  for (const r of data) {
    const name = String(r[0]).trim();
    const tpCtr = Number(r[1]) || 0;
    const looseMl = Number(r[2]) || 0;
    const tpGod = Number(r[4]) || 0;
    const ntpCtr = Number(r[5]) || 0;
    const ntpGod = Number(r[6]) || 0;

    let it = byNorm.get(normName(name));
    if (!it) {
      const k = stemOf(name) + '|' + (sizeOf(name) || '');
      const cand = byStemSize.get(k) || [];
      if (cand.length === 1) it = cand[0];
      else if (cand.length > 1) it = cand.find(c => !usedIds.has(c.id)) || cand[0];
    }
    if (!it) {
      // looser: stem contains or same stem ignoring size
      const stem = stemOf(name);
      const cands = items.filter(i => stemOf(i.name) === stem);
      if (cands.length === 1) it = cands[0];
      else if (cands.length > 1) {
        const sz = sizeOf(name);
        it = cands.find(c => (c.bottle_size_ml || sizeOf(c.name)) === sz) || null;
      }
    }
    if (!it) { report.unmatchedXls.push({ name, tpCtr, looseMl, tpGod, ntpCtr, ntpGod }); continue; }
    usedIds.add(it.id);

    const sizeMl = Number(it.bottle_size_ml) || sizeOf(it.name) || 0;
    const looseFrac = sizeMl > 0 ? looseMl / sizeMl : 0;
    const tgt = {
      counter: tpCtr + looseFrac + ntpCtr,
      store: tpGod + ntpGod,
      ntp: ntpCtr + ntpGod,
      tp: tpCtr + looseFrac + tpGod,
    };
    tgt.phys = tgt.counter + tgt.store;

    const pool = poolOf(it.id) || {};
    const cur = {
      counter: Number(it.counter_stock) || 0,
      store: Number(it.store_stock) || 0,
      phys: (Number(it.counter_stock) || 0) + (Number(it.store_stock) || 0),
      ntp: Number(pool.non_tp) || 0,
      tp: Number(pool.tp) || 0,
    };
    const d = {
      counter: +(tgt.counter - cur.counter).toFixed(3),
      store: +(tgt.store - cur.store).toFixed(3),
      phys: +(tgt.phys - cur.phys).toFixed(3),
      ntp: +(tgt.ntp - cur.ntp).toFixed(3),
      tp: +(tgt.tp - cur.tp).toFixed(3),
    };
    const changed = Math.abs(d.counter) > 0.001 || Math.abs(d.store) > 0.001 || Math.abs(d.ntp) > 0.001;
    report.matched.push({ id: it.id, name: it.name, xlsName: name, sizeMl, cur, tgt, d, changed });
  }

  // liquor items not covered by xls
  for (const it of items) {
    if (Number(it.is_liquor) === 1 && !usedIds.has(it.id)) {
      const has = Math.abs(it.store_stock) > 0.001 || Math.abs(it.counter_stock) > 0.001;
      report.dbOnlyLiquor.push({ id: it.id, name: it.name, store: it.store_stock, counter: it.counter_stock, hasStock: has });
    }
  }

  report.summary = {
    xlsRows: data.length,
    matched: report.matched.length,
    changedRows: report.matched.filter(m => m.changed).length,
    unmatchedXls: report.unmatchedXls.length,
    dbOnlyLiquor: report.dbOnlyLiquor.length,
    dbOnlyLiquorWithStock: report.dbOnlyLiquor.filter(x => x.hasStock).length,
    totalPhysDelta: +report.matched.reduce((s, m) => s + m.d.phys, 0).toFixed(2),
  };
  fs.writeFileSync(path.join(__dirname, '_compare_stock1611_out.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report.summary, null, 2));
  console.log('--- unmatched xls (first 30):');
  report.unmatchedXls.slice(0, 30).forEach(u => console.log('  ', u.name, '| tpC', u.tpCtr, 'loose', u.looseMl, 'tpG', u.tpGod, 'ntpC', u.ntpCtr, 'ntpG', u.ntpGod));
  console.log('--- biggest phys diffs:');
  report.matched.filter(m => m.changed).sort((a, b) => Math.abs(b.d.phys) - Math.abs(a.d.phys)).slice(0, 25)
    .forEach(m => console.log(`  ${m.name} (${m.xlsName}) phys ${m.cur.phys} -> ${m.tgt.phys} (${m.d.phys > 0 ? '+' : ''}${m.d.phys}) ntp ${m.cur.ntp} -> ${m.tgt.ntp}`));
})().catch(e => { console.error(e); process.exit(1); });
