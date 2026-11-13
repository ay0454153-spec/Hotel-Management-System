// Dump EXACT category names from the two client sheets + compare to DB categories.
const XLSX = require('xlsx');
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const FILES = [
  'C:/Users/sachR/Downloads/Menu.xlsx',
  'C:/Users/sachR/Downloads/दीपाली होटल विथ SCM कोड्स.xlsx',
];
const CATLIKE = /categor|category|group|type|class|dept/i;
for (const f of FILES) {
  if (!fs.existsSync(f)) { console.log('MISSING:', f); continue; }
  const wb = XLSX.readFile(f);
  console.log('\n##########', path.basename(f), '— sheets:', wb.SheetNames.join(', '));
  for (const sn of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sn], { defval: '' });
    if (!rows.length) { console.log(`  [${sn}] empty`); continue; }
    const cols = Object.keys(rows[0]);
    console.log(`  [${sn}] ${rows.length} rows — cols:`, cols.join(' | '));
    for (const c of cols) {
      if (!CATLIKE.test(c)) continue;
      const vals = {};
      rows.forEach(r => { const v = String(r[c] ?? '').trim(); if (v) vals[v] = (vals[v] || 0) + 1; });
      console.log(`    <<${c}>>:`, JSON.stringify(vals));
    }
  }
}
// DB side
initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')));
  const q = (s) => { const r = db.exec(s); return r.length ? r[0].values : []; };
  console.log('\n########## DB categories (menu_items counts):');
  q(`SELECT c.id, c.name, COUNT(m.id) n FROM categories c LEFT JOIN menu_items m ON m.category_id=c.id GROUP BY c.id ORDER BY c.name`).forEach(r => console.log('  ', JSON.stringify(r)));
  console.log('\nDB inventory_items.category text values:', JSON.stringify(q('SELECT category, COUNT(*) FROM inventory_items GROUP BY category')));
  db.close();
});
