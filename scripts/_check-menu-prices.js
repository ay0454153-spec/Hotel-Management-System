// Read-only: dump Restaurant_Menu.xlsx prices + compare vs DB menu_items.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');
const X = require('xlsx');

const DB_PATH = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'samindra.db');
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

(async () => {
  const wb = X.readFile('C:/Users/sachR/Downloads/Restaurant_Menu.xlsx');
  const rows = X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
  console.log('header row:', JSON.stringify(rows[0]));
  const items = rows.slice(1).filter(r => r && r[1]).map(r => ({ cat: r[0], name: String(r[1]).trim(), price: Number(r[2]) }));
  console.log('items:', items.length, '| missing price:', items.filter(i => !i.price).length, '| zero price:', items.filter(i => i.price === 0).length);

  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  const db = new SQL.Database(fs.readFileSync(DB_PATH));
  const all = (s, p) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };
  const dbMenu = {};
  all('SELECT id, name, price, is_available FROM menu_items').forEach(r => { dbMenu[norm(r[1])] = { id: r[0], price: r[2], avail: r[3] }; });

  const mismatches = [], missing = [], inactive = [];
  let ok = 0;
  for (const it of items) {
    const d = dbMenu[norm(it.name)];
    if (!d) { missing.push(it); continue; }
    if (!d.avail) { inactive.push(it); continue; }
    if (Number(d.price) !== it.price) mismatches.push({ name: it.name, file: it.price, db: d.price });
    else ok++;
  }

  console.log(`\n=== PRICE COMPARISON (file vs DB) ===`);
  console.log(`match: ${ok} | mismatch: ${mismatches.length} | missing in DB: ${missing.length} | inactive in DB: ${inactive.length}`);
  if (mismatches.length) { console.log('\nMISMATCHES:'); mismatches.forEach(m => console.log(`  ${m.name}: file ₹${m.file} vs DB ₹${m.db}`)); }
  if (missing.length) { console.log('\nMISSING IN DB:'); missing.forEach(m => console.log(`  ${m.name} (${m.cat}) ₹${m.price}`)); }
  if (inactive.length) { console.log('\nINACTIVE IN DB:'); inactive.forEach(m => console.log(`  ${m.name} (${m.cat}) ₹${m.price}`)); }

  console.log('\n=== FULL FILE DUMP (category | item | price) ===');
  items.forEach(i => console.log(`  ${i.cat} | ${i.name} | ₹${i.price}`));
  db.close();
})();
