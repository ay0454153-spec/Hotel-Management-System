// Read-only: fingerprint check — which client data is actually in the DB?
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');
const X = require('xlsx');

const DB_PATH = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'samindra.db');
const D = 'C:/Users/sachR/Downloads/';
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DB_PATH));
  const q = (s, p) => { try { const r = db.exec(s, p); return r.length ? r[0].values : []; } catch (e) { return [['ERR:' + e.message]]; } };

  // Load client file names
  const menuRows = X.utils.sheet_to_json(X.readFile(D + 'Restaurant_Menu.xlsx').Sheets['Menu'], { header: 1 }).slice(1);
  const menuNames = menuRows.filter(r => r[1]).map(r => r[1]);

  const rmRows = X.utils.sheet_to_json(X.readFile(D + 'RawMaterial_Report_2026_09_16_04_28_06.xlsx').Sheets['Worksheet'], { header: 1 });
  const rmNames = rmRows.slice(5).filter(r => r[0]).map(r => r[0]);

  const rcRows = X.utils.sheet_to_json(X.readFile(D + 'Recipe_Report_2026_09_16_04_28_17.xls').Sheets['Sheet1'], { header: 1 });
  const rcNames = rcRows.slice(5).filter(r => r[1]).map(r => r[1]);

  // DB names
  const dbMenu = new Set(q('SELECT name FROM menu_items').map(r => norm(r[0])));
  const dbInv = new Set(q('SELECT name FROM inventory_items').map(r => norm(r[0])));

  // 1. Menu file coverage in menu_items
  const menuHit = menuNames.filter(n => dbMenu.has(norm(n)));
  console.log(`MENU FILE -> menu_items: ${menuHit.length}/${menuNames.length} present`);

  // 2. Recipe items coverage in menu_items
  const rcHit = rcNames.filter(n => dbMenu.has(norm(n)));
  console.log(`RECIPE ITEMS -> menu_items: ${rcHit.length}/${rcNames.length} present`);
  console.log('  sample matched:', rcHit.slice(0, 10).join(' | '));

  // 3. Raw materials coverage in inventory_items
  const rmHit = rmNames.filter(n => dbInv.has(norm(n)));
  console.log(`RAW MATERIALS -> inventory_items: ${rmHit.length}/${rmNames.length} present`);
  console.log('  sample matched:', rmHit.slice(0, 10).join(' | '));

  // 4. What's in menu_items that is NOT in any client file? (old Samindra leftovers)
  const clientNames = new Set([...menuNames, ...rcNames].map(norm));
  const orphans = q('SELECT name FROM menu_items').map(r => r[0]).filter(n => !clientNames.has(norm(n)));
  console.log(`\nmenu_items NOT in any client file (old data): ${orphans.length}`);
  console.log('  sample:', orphans.slice(0, 15).join(' | '));

  // 5. Inventory not in client RM file
  const invOrphans = q('SELECT name FROM inventory_items').map(r => r[0]).filter(n => !new Set(rmNames.map(norm)).has(norm(n)));
  console.log(`inventory_items NOT in RM file (old data): ${invOrphans.length}`);
  console.log('  sample:', invOrphans.slice(0, 15).join(' | '));

  // 6. Recipe tables?
  const rcTables = q("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%recipe%'").map(r => r[0]);
  console.log('\nrecipe tables:', rcTables.length ? rcTables.join(', ') : 'NONE');

  // 7. Liquor menu items count + peg check
  console.log('\nmenu_items with peg_size_ml:', q('SELECT COUNT(*) FROM menu_items WHERE peg_size_ml IS NOT NULL')[0][0]);
  console.log('menu_items linked to inventory:', q('SELECT COUNT(*) FROM menu_items WHERE inventory_item_id IS NOT NULL')[0][0]);
  console.log('menu_items is_liquor=1:', q('SELECT COUNT(*) FROM menu_items WHERE is_liquor=1')[0][0]);

  db.close();
})();
