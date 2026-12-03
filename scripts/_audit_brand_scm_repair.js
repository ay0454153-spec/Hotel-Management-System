// scripts/_audit_brand_scm_repair.js — read-only audit for the Deepali SCM repair CSV.
// Loads %APPDATA%\samindra\clients\hotel-deepali\samindra.db in memory (never writes back)
// and reports: CSV↔DB diffs, SCM candidates for NO-SCM rows from scm_code_map,
// and evidence for each REVIEW dup group. Run: node scripts/_audit_brand_scm_repair.js
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const DBP = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db');
const CSVP = 'C:/Users/sachR/Downloads/hotelbardost-brand-scm-repair.csv';

const allRows = (db, sql, params = []) => {
  const s = db.prepare(sql); s.bind(params);
  const out = []; while (s.step()) out.push(s.getAsObject()); s.free(); return out;
};
const oneRow = (db, sql, params = []) => allRows(db, sql, params)[0] || null;
const norm = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

const parseCsv = (text) => {
  const lines = text.split(/\r?\n/).filter(Boolean);
  const head = lines[0].split(',');
  return lines.slice(1).map(l => {
    const c = l.split(',');
    const o = {}; head.forEach((h, i) => o[h] = c[i] ?? '');
    return o;
  });
};

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DBP));
  const ver = oneRow(db, 'SELECT MAX(version) v FROM schema_version');
  console.log(`DB: ${DBP}  schema v${ver.v}\n`);

  const rows = parseCsv(fs.readFileSync(CSVP, 'utf8'));
  console.log(`CSV rows: ${rows.length}`);

  // ---- 1. CSV ↔ DB field comparison ----
  const scmDiff = [], missing = [], nameDiff = [], sizeDiff = [];
  let scmMatch = 0;
  for (const r of rows) {
    const it = oneRow(db, 'SELECT id,name,bottle_size_ml,scm_item_code,mrp,is_liquor FROM inventory_items WHERE id=?', [r.item_id]);
    if (!it) { missing.push(r); continue; }
    if (norm(it.name) !== norm(r.brand_name)) nameDiff.push({ r, db: it.name });
    if (Number(r.size_ml) && Number(it.bottle_size_ml) !== Number(r.size_ml)) sizeDiff.push({ r, db: it.bottle_size_ml });
    const csvScm = (r.scm_code || '').trim(), dbScm = (it.scm_item_code || '').trim();
    if (csvScm === dbScm) scmMatch++;
    else scmDiff.push({ id: r.item_id, name: r.brand_name, csv: csvScm || '(empty)', db: dbScm || '(empty)' });
  }
  console.log(`\n== FIELD COMPARISON ==`);
  console.log(`scm match: ${scmMatch}, scm DIFF: ${scmDiff.length}, rows missing in DB: ${missing.length}, name diff: ${nameDiff.length}, size diff: ${sizeDiff.length}`);
  for (const d of scmDiff) console.log(`  SCM DIFF id=${d.id} ${d.name}  csv=${d.csv} db=${d.db}`);
  for (const r of missing) console.log(`  MISSING id=${r.item_id} ${r.brand_name}`);
  for (const d of nameDiff) console.log(`  NAME DIFF id=${d.r.item_id} csv="${d.r.brand_name}" db="${d.db}"`);
  for (const d of sizeDiff) console.log(`  SIZE DIFF id=${d.r.item_id} csv=${d.r.size_ml} db=${d.db}`);

  // ---- 2. NO-SCM rows: hunt codes in scm_code_map ----
  const noScm = rows.filter(r => /NO SCM/.test(r.action));
  console.log(`\n== NO-SCM ROWS (${noScm.length}) — scm_code_map candidates ==`);
  const allMap = allRows(db, 'SELECT code,brand,size_label,size_ml FROM scm_code_map');
  for (const r of noScm) {
    const tokens = norm(r.brand_name).replace(/\s*\d+\s*ML\s*/i, ' ').split(' ').filter(t => t.length > 2);
    const hits = allMap.filter(m => {
      const mb = norm(m.brand);
      return tokens.length && tokens.every(t => mb.includes(t)) && Number(m.size_ml) === Number(r.size_ml);
    });
    // looser: brand stem + any size
    const loose = hits.length ? hits : allMap.filter(m => {
      const mb = norm(m.brand);
      const stem = tokens.slice(0, 2).join(' ');
      return stem && mb.includes(stem);
    });
    console.log(`  id=${r.item_id} "${r.brand_name}" ${r.size_ml}ml → ${loose.length ? '' : 'NO CANDIDATES'}`);
    loose.forEach(m => console.log(`      ${m.code} | ${m.brand} | ${m.size_label} (${m.size_ml}ml)`));
  }

  // ---- 3. Dup groups evidence ----
  const groups = {};
  rows.filter(r => r.dup_group).forEach(r => (groups[r.dup_group] ||= []).push(r));
  console.log(`\n== DUP GROUPS ==`);
  for (const [g, members] of Object.entries(groups)) {
    console.log(`\n  GROUP ${g}:`);
    for (const r of members) {
      const menus = allRows(db, 'SELECT id,name,peg_size_ml,price,is_available FROM menu_items WHERE inventory_item_id=?', [r.item_id]);
      const pi = oneRow(db, 'SELECT COUNT(*) n, MAX(purchases.tp_date) last FROM purchase_items JOIN purchases ON purchases.id=purchase_items.purchase_id WHERE purchase_items.inventory_item_id=?', [r.item_id]);
      const mv = oneRow(db, 'SELECT COUNT(*) n FROM stock_movements WHERE inventory_item_id=?', [r.item_id]);
      const bi = oneRow(db, 'SELECT COUNT(*) n FROM bill_items bi JOIN menu_items m ON m.id=bi.menu_item_id WHERE m.inventory_item_id=?', [r.item_id]);
      const it = oneRow(db, 'SELECT id,scm_item_code,current_stock,store_stock,counter_stock FROM inventory_items WHERE id=?', [r.item_id]);
      console.log(`    id=${r.item_id} "${r.brand_name}" scm=${it?.scm_item_code || '-'} stock=${it?.current_stock} menus=${menus.length} purchases=${pi.n} (last=${pi.last || '-'}) movements=${mv.n} sales=${bi.n}`);
      menus.forEach(m => console.log(`        menu ${m.id}: "${m.name}" ${m.peg_size_ml || 'sealed'} ₹${m.price} ${m.is_available ? '' : '[hidden]'}`));
    }
  }

  // ---- 4. DB-wide SCM dup check ----
  const dupScm = allRows(db, `SELECT scm_item_code, COUNT(*) n, GROUP_CONCAT(id) ids FROM inventory_items WHERE scm_item_code IS NOT NULL AND scm_item_code != '' GROUP BY scm_item_code HAVING n>1`);
  console.log(`\n== SCM COLLISIONS IN DB: ${dupScm.length} ==`);
  dupScm.forEach(d => console.log(`  ${d.scm_item_code} → ids ${d.ids}`));

  // ---- 5. Liquor rows with NO SCM in DB (beyond CSV's list) ----
  const dbNoScm = allRows(db, `SELECT id,name,bottle_size_ml FROM inventory_items WHERE is_liquor=1 AND COALESCE(is_parent_brand,0)=0 AND (scm_item_code IS NULL OR scm_item_code='') ORDER BY id`);
  console.log(`\n== ALL LIQUOR ROWS MISSING SCM IN DB: ${dbNoScm.length} ==`);
  dbNoScm.forEach(d => console.log(`  id=${d.id} ${d.name} ${d.bottle_size_ml || '?'}ml`));
  db.close();
})();
