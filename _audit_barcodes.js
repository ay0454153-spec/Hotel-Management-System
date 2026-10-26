const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const XLSX = require('xlsx');

(async () => {
  // 1. CSV — ItemShortCode column = barcode
  const wb1 = XLSX.readFile('C:/Users/sachR/Downloads/Item_AreawisePrice_99722.csv');
  const rows = XLSX.utils.sheet_to_json(wb1.Sheets[wb1.SheetNames[0]], { defval: '' });
  console.log('=== CSV ===', rows.length, 'rows | cols:', JSON.stringify(Object.keys(rows[0])));
  const hasCode = rows.filter(r => String(r['ItemShortCode'] || '').trim().length >= 6);
  const ean = hasCode.filter(r => /^\d{8,14}$/.test(String(r['ItemShortCode']).trim()));
  console.log(`rows with ItemShortCode>=6 chars: ${hasCode.length} | EAN-looking: ${ean.length}`);
  console.log('samples:', JSON.stringify(hasCode.slice(0, 5).map(r => [r.ItemName, r.ItemShortCode])));
  console.log('SapCode non-empty:', rows.filter(r => String(r.SapCode || '').trim()).length);
  const food = hasCode.filter(r => /food|snack|kitchen/i.test(r.CategoryName || ''));
  console.log('food-cat rows with code:', food.length, JSON.stringify(food.slice(0, 5).map(r => [r.CategoryName, r.ItemName, r.ItemShortCode])));

  // 2. XLSX — does the recipe file carry codes?
  const wb2 = XLSX.readFile('C:/Users/sachR/Downloads/item_recipee_converted-1.xlsx');
  console.log('=== XLSX ===', wb2.SheetNames);
  for (const sn of wb2.SheetNames) {
    const r2 = XLSX.utils.sheet_to_json(wb2.Sheets[sn], { defval: '' });
    console.log(sn, ':', r2.length, 'rows | cols:', JSON.stringify(Object.keys(r2[0] || {}).slice(0, 12)));
  }

  // 3. DB coverage + name-match potential
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')));
  const all = (s, p = []) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };
  console.log('=== DB ===');
  console.log('menu total:', all('SELECT COUNT(*) FROM menu_items')[0][0]);
  console.log('with barcode:', all(`SELECT COUNT(*) FROM menu_items WHERE barcode IS NOT NULL AND barcode<>''`)[0][0]);
  console.log('with short_code:', all(`SELECT COUNT(*) FROM menu_items WHERE short_code IS NOT NULL AND short_code<>''`)[0][0]);
  console.log('code-ish cols:', JSON.stringify(all(`SELECT name FROM pragma_table_info('menu_items')`).map(r => r[0]).filter(c => /bar|short|code|sku/i.test(c))));
  const menuNames = new Map(all('SELECT id, name FROM menu_items').map(r => [String(r[1]).toLowerCase().trim(), r[0]]));
  let match = 0; const noMatch = [];
  for (const r of hasCode) {
    if (menuNames.has(String(r.ItemName).toLowerCase().trim())) match++;
    else noMatch.push(r.ItemName);
  }
  console.log(`CSV rows with code matching menu by name: ${match}/${hasCode.length}`);
  if (noMatch.length) console.log('no-name-match samples:', JSON.stringify(noMatch.slice(0, 10)));
  db.close();
})();
