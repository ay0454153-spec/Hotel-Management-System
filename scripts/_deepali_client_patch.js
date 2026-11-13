// Patch CLIENT's backup -> same 9 categories + Nashik, preserving their 97 bills/history.
// IN  : Downloads\hotelbardost-backup-1794577716763.db (v102, client live DB)
// OUT : Downloads\Hotel_Deepali_forClient\samindra.db (drop-in replacement)
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const XLSX = require('xlsx');

const IN = 'C:\\Users\\sachR\\Downloads\\hotelbardost-backup-1794577716763.db';
const OUT_DIR = 'C:\\Users\\sachR\\Downloads\\Hotel_Deepali_forClient';
const OUT = path.join(OUT_DIR, 'samindra.db');
const SHEET = 'C:/Users/sachR/Downloads/Dipali_Hotel_Menu_Master_SCM_Checked (1).xlsx';

const SHEET_CLASSES = ['IMFL', 'MML', 'Wines', 'Fermated Laqours', 'Mild Laqour'];
const KITCHEN_CATS = ['Food', 'Cold Drinks', 'Snacks', 'Cigarettes'];
const CANON2SHEET = { spirits: 'IMFL', wine: 'Wines', fermented: 'Fermated Laqours', mild: 'Mild Laqour', mml: 'MML' };
const SHEET2SHEET = { 'imfl': 'IMFL', 'mml': 'MML', 'wines': 'Wines', 'wine': 'Wines', 'fermated laqours': 'Fermated Laqours', 'fermented': 'Fermated Laqours', 'mild laqour': 'Mild Laqour', 'mild': 'Mild Laqour' };
const KEEP_KITCHEN = ['Cold Drinks', 'Snacks', 'Cigarettes'];
const oldBar = ['Whisky', 'Vodka', 'Scotch', 'Rum', 'Gin', 'Wine', 'Breezer', 'Strong Beer', 'Mild Beer', 'Brandy', 'Liquor', 'Beer', 'Other Bar'];

const wb = XLSX.readFile(SHEET);
const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
const colOf = k => Object.keys(rows[0]).find(c => c.toUpperCase().includes(k));
const cScm = colOf('SCM'), cMenu = colOf('MENU'), cBrand = colOf('BRAND'), cCat = colOf('CATEGORY');
const scm2cls = {}, name2cls = {};
for (const r of rows) {
  const cls = SHEET2SHEET[String(r[cCat] || '').trim().toLowerCase()];
  if (!cls) continue;
  const scm = String(r[cScm] || '').trim(), mn = String(r[cMenu] || '').trim().toUpperCase(), bn = String(r[cBrand] || '').trim().toUpperCase();
  if (scm) scm2cls[scm] = cls;
  if (mn) name2cls[mn] = cls;
  if (bn) name2cls[bn] = cls;
}
console.log('xlsx lookups:', Object.keys(scm2cls).length, 'scm /', Object.keys(name2cls).length, 'names');

initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(IN));
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o; };
  const run = (s, p = []) => { const st = db.prepare(s); st.bind(p); st.step(); st.free(); };
  const one = (s, p = []) => all(s, p)[0];
  console.log('bills before:', one('SELECT COUNT(*) n FROM bills').n, '| schema v:', one('SELECT MAX(version) v FROM schema_version').v);
  const catCols = all('PRAGMA table_info(categories)').map(c => c.name);
  console.log('cat cols:', catCols.join(','));
  const hasPrint = catCols.includes('print_kot');
  const mkCat = (name, type, sort) => {
    const ex = one('SELECT id FROM categories WHERE name=?', [name]);
    if (ex) return ex.id;
    const cols = ['name', 'item_type'], vals = [name, type];
    if (catCols.includes('sort_order')) { cols.push('sort_order'); vals.push(sort); }
    if (catCols.includes('created_at')) { cols.push('created_at'); vals.push(new Date().toISOString().replace('T', ' ').slice(0, 19)); }
    if (hasPrint) { cols.push('print_kot', 'print_bar'); vals.push(type === 'kitchen' ? 1 : 0, type === 'bar' ? 1 : 0); }
    run(`INSERT INTO categories (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, vals);
    return one('SELECT id FROM categories WHERE name=?', [name]).id;
  };

  db.run('BEGIN');
  try {
    const C = {};
    SHEET_CLASSES.forEach((n, i) => { C[n] = mkCat(n, 'bar', i + 1); });
    KITCHEN_CATS.forEach((n, i) => { C[n] = mkCat(n, 'kitchen', i + 20); });
    console.log('cat ids:', JSON.stringify(C));

    for (const i of all('SELECT id,name,category,excise_class,scm_item_code,is_liquor FROM inventory_items')) {
      let cls = null;
      if (i.is_liquor) {
        cls = CANON2SHEET[String(i.excise_class || '').toLowerCase()] || scm2cls[String(i.scm_item_code || '').trim()] || name2cls[String(i.name || '').trim().toUpperCase()] || null;
        if (!cls) console.log('  WARN no class:', i.name);
      } else {
        cls = KEEP_KITCHEN.includes(i.category) ? i.category : 'Food';
      }
      if (cls) run('UPDATE inventory_items SET category=? WHERE id=?', [cls, i.id]);
    }

    const menus = all(`SELECT m.id,m.name,m.category,m.category_id,i.is_liquor lq,i.excise_class ec,i.scm_item_code scm
                       FROM menu_items m LEFT JOIN inventory_items i ON i.id=m.inventory_item_id`);
    let moved = 0, unlinked = 0;
    for (const m of menus) {
      let cls = null;
      if (m.lq) cls = CANON2SHEET[String(m.ec || '').toLowerCase()] || scm2cls[String(m.scm || '').trim()] || name2cls[String(m.name || '').trim().toUpperCase()] || null;
      if (!cls) { cls = (oldBar.includes(m.category) && !m.lq) ? 'Food' : (KEEP_KITCHEN.includes(m.category) ? m.category : 'Food'); if (oldBar.includes(m.category)) unlinked++; }
      run('UPDATE menu_items SET category_id=?, category=? WHERE id=?', [C[cls], cls, m.id]);
      moved++;
    }
    console.log('menu rehomed:', moved, '| unlinked oldBar->Food:', unlinked);

    // Delete old categories ONLY if no table's category_id column still references them
    const catTables = all("SELECT name FROM sqlite_master WHERE type='table'").map(t => t.name);
    const keepIds = Object.values(C);
    for (const t of catTables) {
      if (t === 'categories') continue;
      const cols = all(`PRAGMA table_info(${t})`).map(c => c.name);
      if (!cols.includes('category_id')) continue;
      const refs = all(`SELECT category_id, COUNT(*) n FROM ${t} WHERE category_id NOT IN (${keepIds.join(',')}) AND category_id IS NOT NULL GROUP BY category_id`);
      if (refs.length) console.log(`  refs in ${t}:`, JSON.stringify(refs));
    }
    const old = all(`SELECT c.id,c.name,(SELECT COUNT(*) FROM menu_items m WHERE m.category_id=c.id) n FROM categories c WHERE c.id NOT IN (${keepIds.join(',')})`);
    for (const r of old) {
      if (r.n === 0) { run('DELETE FROM categories WHERE id=?', [r.id]); console.log('deleted:', r.name); }
      else console.log('KEEP(nonempty):', r.name, r.n);
    }

    run("UPDATE settings SET value='Nashik' WHERE key='excise_district'");
    db.run('COMMIT');
  } catch (e) { db.run('ROLLBACK'); console.log('TX FAILED:', e.message); process.exit(1); }

  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT, Buffer.from(db.export()));
  console.log('wrote:', OUT, fs.statSync(OUT).size);
  console.log('bills after:', one('SELECT COUNT(*) n FROM bills').n);
  console.log('integrity:', JSON.stringify(all('PRAGMA integrity_check')[0]), '| fk:', all('PRAGMA foreign_key_check').length);
  console.log('final cats:', JSON.stringify(all('SELECT name,item_type,(SELECT COUNT(*) FROM menu_items m WHERE m.category_id=c.id) n FROM categories c ORDER BY item_type,name')));
  console.log('district:', JSON.stringify(all("SELECT value FROM settings WHERE key='excise_district'")), '| identity:', JSON.stringify(all("SELECT value FROM settings WHERE key='restaurant_name'")));
  db.close();
}).catch(e => console.log('ERR', e.message));
