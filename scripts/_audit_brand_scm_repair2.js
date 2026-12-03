// scripts/_audit_brand_scm_repair2.js — name-match pass: do the 15 "missing" CSV items
// exist in the live hotel-deepali DB under other ids? Also list live liquor items
// absent from the CSV. Read-only. Run: node scripts/_audit_brand_scm_repair2.js
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const DBP = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db');
const CSVP = 'C:/Users/sachR/Downloads/hotelbardost-brand-scm-repair.csv';
const allRows = (db, sql, p = []) => { const s = db.prepare(sql); s.bind(p); const o = []; while (s.step()) o.push(s.getAsObject()); s.free(); return o; };
const norm = s => String(s || '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const stem = s => norm(s).replace(/\b\d+\s*ML\b/g, '').replace(/\bML\b/g, '').replace(/\b(PET|OS|W|CAN|BOTTLE|OLD STYLE)\b/g, '').replace(/\s+/g, ' ').trim();

const parseCsv = t => t.split(/\r?\n/).filter(Boolean).slice(1).map(l => {
  const [item_id, brand_name, size_ml, scm_code, mrp, cost, stock, created_at, excise_class, pos_category, dup_group, action] = l.split(',');
  return { item_id, brand_name, size_ml, scm_code, mrp, cost, stock, created_at, excise_class, pos_category, dup_group, action: action || '' };
});

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DBP));
  const rows = parseCsv(fs.readFileSync(CSVP, 'utf8'));
  const csvIds = new Set(rows.map(r => Number(r.item_id)));
  const live = allRows(db, `SELECT id,name,bottle_size_ml,scm_item_code,mrp,excise_class,current_stock FROM inventory_items WHERE COALESCE(is_liquor,0)=1 AND COALESCE(is_parent_brand,0)=0 ORDER BY id`);

  // 1. missing-by-id CSV rows → stem match against live
  console.log('== CSV rows missing by id — stem matches in live DB ==');
  for (const r of rows) {
    if (allRows(db, 'SELECT id FROM inventory_items WHERE id=?', [r.item_id]).length) continue;
    const st = stem(r.brand_name);
    const hits = live.filter(it => stem(it.name) === st && Number(it.bottle_size_ml) === Number(r.size_ml));
    const looseHits = hits.length ? hits : live.filter(it => { const s2 = stem(it.name); return s2 && st && (s2.includes(st) || st.includes(s2)); });
    console.log(`\n  csv id=${r.item_id} "${r.brand_name}" ${r.size_ml}ml scm=${r.scm_code || '-'} stock=${r.stock}`);
    if (!looseHits.length) console.log('     → NO live candidate');
    looseHits.forEach(h => console.log(`     → live id=${h.id} "${h.name}" ${h.bottle_size_ml}ml scm=${h.scm_item_code || '-'} stock=${h.current_stock}`));
  }

  // 2. live liquor items not in CSV
  console.log('\n== LIVE liquor items NOT in CSV ==');
  const csvStems = new Map();
  rows.forEach(r => { const k = stem(r.brand_name) + '|' + r.size_ml; (csvStems.get(k) || csvStems.set(k, []).get(k)).push(r); });
  const extras = live.filter(it => !csvIds.has(it.id));
  for (const it of extras) {
    const k = stem(it.name) + '|' + it.bottle_size_ml;
    const near = csvStems.get(k);
    console.log(`  id=${it.id} "${it.name}" ${it.bottle_size_ml}ml scm=${it.scm_item_code || '-'} ${near ? `↔ CSV ${near.map(n => n.item_id).join(',')}` : ''}`);
  }
  db.close();
})();
