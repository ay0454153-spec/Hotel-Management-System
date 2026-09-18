// scripts/menu-price-audit.js
// Read-only forensic audit + dry-run preview for the client menu price file.
// Usage: node scripts/menu-price-audit.js [xlsxPath] [dbPath]
const path = require('path');
const fs = require('fs');
const initSqlJs = require('sql.js');
const XLSX = require('xlsx');
const { preview, norm } = require('./menu-price-import');

const XLSX_PATH = process.argv[2] || 'C:\\Users\\sachR\\Downloads\\Restaurant_Menu.xlsx';
const DB_PATH = process.argv[3] || path.join(process.env.APPDATA, 'samindra', 'samindra.db');

function all(db, sql, params = []) {
  const s = db.prepare(sql); s.bind(params);
  const out = []; while (s.step()) out.push(s.getAsObject()); s.free(); return out;
}

async function main() {
  // --- Parse workbook ---
  const wb = XLSX.readFile(XLSX_PATH);
  const sheetName = wb.SheetNames.includes('Menu') ? 'Menu' : wb.SheetNames[0];
  const ws = wb.Sheets[sheetName];
  const raw = XLSX.utils.sheet_to_json(ws, { defval: '' });
  const clientRows = raw.map(r => ({
    category: r.Category ?? r.category ?? '',
    item: r.Item ?? r.item ?? '',
    price: r.Price ?? r.price ?? ''
  }));

  // --- Open DB read-only ---
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DB_PATH));

  const cols = all(db, 'PRAGMA table_info(menu_items)').map(r => r.name);
  const hasLegacyCat = cols.includes('category');
  const hasImportSource = cols.includes('import_source');
  const menuRows = all(db, `
    SELECT m.id, m.name, m.price, m.category_id, m.is_available,
           ${hasImportSource ? 'm.import_source,' : 'NULL as import_source,'}
           COALESCE(c.name, ${hasLegacyCat ? 'm.category' : 'NULL'}) as category_name
    FROM menu_items m LEFT JOIN categories c ON m.category_id = c.id`);

  const priced = menuRows.filter(r => r.price !== null && Number(r.price) !== 0).length;
  const unpriced = menuRows.length - priced;

  // duplicate db names (normalized)
  const nameCount = {};
  menuRows.forEach(r => { const k = norm(r.name); nameCount[k] = (nameCount[k] || 0) + 1; });
  const dupDbNames = Object.entries(nameCount).filter(([, c]) => c > 1);
  // duplicate db category+item
  const ciCount = {};
  menuRows.forEach(r => { const k = norm(r.category_name) + '|' + norm(r.name); ciCount[k] = (ciCount[k] || 0) + 1; });
  const dupDbCatItem = Object.entries(ciCount).filter(([, c]) => c > 1);
  // duplicate client rows
  const cliCount = {};
  clientRows.forEach(r => { const k = norm(r.category) + '|' + norm(r.item); cliCount[k] = (cliCount[k] || 0) + 1; });
  const dupClient = Object.entries(cliCount).filter(([, c]) => c > 1);

  const { rows, totals } = preview(clientRows, menuRows);

  // items in DB but absent from client file
  const clientKeys = new Set(clientRows.map(r => norm(r.category) + '|' + norm(r.item)));
  const clientItems = new Set(clientRows.map(r => norm(r.item)));
  const dbNotInFile = menuRows.filter(r => !clientKeys.has(norm(r.category_name) + '|' + norm(r.name)) && !clientItems.has(norm(r.name)));

  console.log('================ MENU PRICE IMPORT AUDIT ================');
  console.log('XLSX:', XLSX_PATH, '| sheet:', sheetName);
  console.log('DB:', DB_PATH);
  console.log('---------------------------------------------------------');
  console.log('SOURCE ROWS:', clientRows.length);
  console.log('DB MENU ITEMS:', menuRows.length);
  console.log('DB PRICED:', priced, '| DB UNPRICED:', unpriced);
  console.log('DUP DB NAMES:', dupDbNames.length, '| DUP DB CAT+ITEM:', dupDbCatItem.length, '| DUP CLIENT ROWS:', dupClient.length);
  console.log('---------------------------------------------------------');
  console.log('TOTALS:', JSON.stringify(totals, null, 2));
  console.log('---------------------------------------------------------');
  const byAction = a => rows.filter(r => r.action === a);
  console.log('UPDATE_PRICE:', byAction('UPDATE_PRICE').length);
  byAction('UPDATE_PRICE').forEach(r => console.log(`  [${r.dbItemId}] ${r.category} | ${r.item} | ${r.currentPrice} -> ${r.newPrice}`));
  console.log('UNMATCHED:', byAction('UNMATCHED').length);
  byAction('UNMATCHED').forEach(r => console.log(`  ${r.category} | ${r.item} | ${r.clientPrice}`));
  console.log('AMBIGUOUS:', byAction('AMBIGUOUS').length);
  byAction('AMBIGUOUS').forEach(r => console.log(`  ${r.category} | ${r.item} | ${r.clientPrice} | ${r.reason}`));
  console.log('CATEGORY_MISMATCH:', byAction('CATEGORY_MISMATCH').length);
  byAction('CATEGORY_MISMATCH').forEach(r => console.log(`  ${r.category} | ${r.item} | ${r.clientPrice} | ${r.reason}`));
  console.log('INVALID_PRICE:', byAction('INVALID_PRICE').length);
  byAction('INVALID_PRICE').forEach(r => console.log(`  ${r.category} | ${r.item} | "${r.clientPrice}" | ${r.reason}`));
  console.log('---------------------------------------------------------');
  console.log('DB ITEMS NOT IN FILE:', dbNotInFile.length);
  dbNotInFile.slice(0, 40).forEach(r => console.log(`  [${r.id}] ${r.category_name} | ${r.name} | ${r.price}`));
  if (dbNotInFile.length > 40) console.log(`  ... +${dbNotInFile.length - 40} more`);
  console.log('=========================================================');

  db.close();
}
main().catch(e => { console.error(e); process.exit(1); });
