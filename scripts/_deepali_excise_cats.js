// Deepali: replace categories with client-sheet set only.
// Bar cats = excise classes from Dipali_Hotel_Menu_Master_SCM_Checked (exact sheet spellings):
//   IMFL / MML / Wines / Fermated Laqours / Mild Laqour
// Kitchen cats = Menu.xlsx Category values: Food / Cold Drinks / Snacks / Cigarettes (Cigaratte normalized).
// Mapping: inventory_items.excise_class (spirits->IMFL, wine->Wines, fermented->Fermated Laqours,
// mild->Mild Laqour, mml->MML); fallback = scm_item_code/name match against the xlsx.
// Menu items rehome via inventory_item_id; kitchen cats collapse to Food; everything else deleted.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const XLSX = require('xlsx');

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db');
const BAK = DB.replace(/\.db$/, `.pre-excisecats-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.bak`);
const OUT = 'C:\\Users\\sachR\\Downloads\\Hotel_Deepali\\samindra.db';
const SHEET = 'C:/Users/sachR/Downloads/Dipali_Hotel_Menu_Master_SCM_Checked (1).xlsx';

const SHEET_CLASSES = ['IMFL', 'MML', 'Wines', 'Fermated Laqours', 'Mild Laqour'];
const KITCHEN_CATS = ['Food', 'Cold Drinks', 'Snacks', 'Cigarettes'];
const CANON2SHEET = { spirits: 'IMFL', wine: 'Wines', fermented: 'Fermated Laqours', mild: 'Mild Laqour', mml: 'MML' };
const SHEET2SHEET = { 'imfl': 'IMFL', 'mml': 'MML', 'wines': 'Wines', 'wine': 'Wines', 'fermated laqours': 'Fermated Laqours', 'fermented': 'Fermated Laqours', 'mild laqour': 'Mild Laqour', 'mild': 'Mild Laqour' };
const KEEP_KITCHEN = ['Cold Drinks', 'Snacks', 'Cigarettes'];

// xlsx lookups: scm code -> sheet class, menu name (upper) -> sheet class
const wb = XLSX.readFile(SHEET);
const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
const colOf = (k) => Object.keys(rows[0]).find(c => c.toUpperCase().includes(k));
const cScm = colOf('SCM'), cMenu = colOf('MENU'), cBrand = colOf('BRAND'), cCat = colOf('CATEGORY');
const scm2cls = {}, name2cls = {};
for (const r of rows) {
  const cls = SHEET2SHEET[String(r[cCat] || '').trim().toLowerCase()];
  if (!cls) continue;
  const scm = String(r[cScm] || '').trim();
  const mn = String(r[cMenu] || '').trim().toUpperCase();
  const bn = String(r[cBrand] || '').trim().toUpperCase();
  if (scm) scm2cls[scm] = cls;
  if (mn) name2cls[mn] = cls;
  if (bn) name2cls[bn] = cls;
}
console.log('xlsx lookups: scm', Object.keys(scm2cls).length, 'names', Object.keys(name2cls).length);

initSqlJs().then(SQL => {
  fs.copyFileSync(DB, BAK);
  console.log('backup:', BAK);
  const db = new SQL.Database(fs.readFileSync(DB));
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o; };
  const run = (s, p = []) => { const st = db.prepare(s); st.bind(p); st.step(); st.free(); };
  const one = (s, p = []) => all(s, p)[0];
  const catCols = all('PRAGMA table_info(categories)').map(c => c.name);
  const mkCat = (name, type, sort) => {
    const ex = one('SELECT id FROM categories WHERE name=?', [name]);
    if (ex) return ex.id;
    const cols = ['name', 'item_type'], vals = [name, type];
    if (catCols.includes('sort_order')) { cols.push('sort_order'); vals.push(sort); }
    if (catCols.includes('created_at')) { cols.push('created_at'); vals.push(new Date().toISOString().replace('T', ' ').slice(0, 19)); }
    run(`INSERT INTO categories (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, vals);
    return one('SELECT id FROM categories WHERE name=?', [name]).id;
  };

  db.run('BEGIN');
  try {
    const C = {};
    SHEET_CLASSES.forEach((n, i) => { C[n] = mkCat(n, 'bar', i + 1); });
    KITCHEN_CATS.forEach((n, i) => { C[n] = mkCat(n, 'kitchen', i + 20); });
    console.log('cat ids:', JSON.stringify(C));

    // ---- inventory_items ----
    const inv = all('SELECT id,name,category,excise_class,scm_item_code,is_liquor FROM inventory_items');
    const noClass = [];
    for (const i of inv) {
      let cls = null;
      if (i.is_liquor) {
        cls = CANON2SHEET[String(i.excise_class || '').toLowerCase()] || scm2cls[String(i.scm_item_code || '').trim()] || name2cls[String(i.name || '').trim().toUpperCase()] || null;
        if (!cls) { noClass.push(i.name); continue; } // leave as-is, flag below
      } else {
        cls = KEEP_KITCHEN.includes(i.category) ? i.category : 'Food';
      }
      run('UPDATE inventory_items SET category=? WHERE id=?', [cls, i.id]);
    }
    if (noClass.length) console.log('WARN liquor with no class:', noClass.length, noClass.slice(0, 15));

    // ---- menu_items ----
    const menus = all(`SELECT m.id,m.name,m.category,m.category_id,m.inventory_item_id,
                      i.is_liquor lq, i.excise_class ec, i.scm_item_code scm, i.category invcat
                      FROM menu_items m LEFT JOIN inventory_items i ON i.id=m.inventory_item_id`);
    const oldBar = ['Whisky','Vodka','Scotch','Rum','Gin','Wine','Breezer','Strong Beer','Mild Beer','Brandy','Liquor','Beer','Other Bar'];
    const unmatched = [];
    for (const m of menus) {
      let cls = null;
      if (m.lq) {
        cls = CANON2SHEET[String(m.ec || '').toLowerCase()] || scm2cls[String(m.scm || '').trim()] || name2cls[String(m.name || '').trim().toUpperCase()] || null;
      }
      if (!cls) { // non-liquor OR unclassifiable liquor
        if (oldBar.includes(m.category) && !m.lq) { unmatched.push(`${m.id}:${m.name}`); continue; }
        cls = KEEP_KITCHEN.includes(m.category) ? m.category : 'Food';
      }
      run('UPDATE menu_items SET category_id=?, category=? WHERE id=?', [C[cls], cls, m.id]);
    }
    if (unmatched.length) console.log('WARN unlinked bar menu items (kept in Food):', unmatched.length, unmatched.slice(0, 15));

    // rehome flagged leftovers into Food so no old cat refs remain
    for (const s of unmatched) {
      const id = +s.split(':')[0];
      run('UPDATE menu_items SET category_id=?, category=? WHERE id=?', [C['Food'], 'Food', id]);
    }

    // ---- delete categories with zero menu items (not in the 9) ----
    const keep = Object.values(C);
    const rest = all(`SELECT c.id,c.name,(SELECT COUNT(*) FROM menu_items m WHERE m.category_id=c.id) n FROM categories c WHERE c.id NOT IN (${keep.join(',')})`);
    for (const r of rest) {
      if (r.n === 0) { run('DELETE FROM categories WHERE id=?', [r.id]); console.log('deleted:', r.name); }
      else console.log('KEEP(nonempty):', r.name, r.n);
    }
    db.run('COMMIT');
  } catch (e) { db.run('ROLLBACK'); console.log('TX FAILED:', e.message); process.exit(1); }

  fs.writeFileSync(DB, Buffer.from(db.export()));
  console.log('wrote:', DB);
  console.log('integrity:', JSON.stringify(all('PRAGMA integrity_check')[0]), '| fk:', all('PRAGMA foreign_key_check').length);
  console.log('final:', JSON.stringify(all("SELECT c.name,c.item_type,(SELECT COUNT(*) FROM menu_items m WHERE m.category_id=c.id) n FROM categories c ORDER BY c.item_type,c.id")));
  console.log('inv cats:', JSON.stringify(all('SELECT category,COUNT(*) FROM inventory_items GROUP BY category')));
  db.close();
  fs.copyFileSync(DB, OUT);
  console.log('handover:', OUT);
}).catch(e => { console.log('ERR', e.message); process.exit(1); });
