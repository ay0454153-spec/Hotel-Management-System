// Investigate the ₹0 items: check ALL columns in both sheets for any
// price source (Reconciliation price, MRP, recipe-report price cols).
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');
const X = require('xlsx');
const D = 'C:/Users/sachR/Downloads/';
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

(async () => {
  // ---- RM report: full header + all price-ish columns ----
  const rmWb = X.readFile(D + 'RawMaterial_Report_2026_09_16_04_28_06.xlsx');
  const rmRows = X.utils.sheet_to_json(rmWb.Sheets[rmWb.SheetNames[0]], { header: 1 });
  const rmHdr = rmRows[4];
  console.log('=== RM REPORT COLUMNS ===');
  rmHdr.forEach((h, i) => console.log(`  [${i}] ${h}`));

  // ---- Recipe report: full header ----
  const rcWb = X.readFile(D + 'Recipe_Report_2026_09_16_04_28_17.xls');
  const rcRows = X.utils.sheet_to_json(rcWb.Sheets[rcWb.SheetNames[0]], { header: 1 });
  console.log('\n=== RECIPE REPORT COLUMNS ===');
  (rcRows[4] || []).forEach((h, i) => console.log(`  [${i}] ${h}`));
  console.log('sample recipe row:', JSON.stringify(rcRows[5]));

  // ---- the 11 no-price liquor items: check ALL their RM columns ----
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  const db = new SQL.Database(fs.readFileSync(path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'samindra.db')));
  const zeroLiq = db.exec("SELECT name FROM menu_items WHERE is_liquor=1 AND is_available=1 AND price=0")[0].values.map(r => r[0]);
  console.log(`\n=== ${zeroLiq.length} ZERO-PRICE LIQUOR ITEMS — full RM row data ===`);
  const col = (n) => rmHdr.indexOf(n);
  const rmByName = {};
  rmRows.slice(5).forEach(r => { if (r[col('Name')]) rmByName[norm(r[col('Name')])] = r; });
  // map item -> ingredient RM via recipe report
  const rcByItem = {};
  rcRows.slice(5).forEach(r => { if (r[1]) rcByItem[norm(r[1])] = r[6]; });
  zeroLiq.forEach(name => {
    const rmName = rcByItem[norm(name)];
    const r = rmByName[norm(rmName)];
    if (!r) { console.log(`  ${name} -> RM "${rmName}" NOT FOUND`); return; }
    console.log(`  ${name} -> ${rmName}: purch=${r[col('Purchase Price')]} transf=${r[col('Transfer Price')]} reconc=${r[col('Reconciliation price')]} tax%=${r[col('Tax(%)')]} qty_gm_ml=${r[col('Quantity (in gm/ml)')]} brand=${r[col('Brand')]}`);
  });

  // ---- the 77 zero-price food items: any price in recipe report? ----
  const zeroFood = db.exec("SELECT name FROM menu_items WHERE is_liquor=0 AND is_available=1 AND price=0 AND import_source='recipe_import'")[0].values.map(r => r[0]);
  console.log(`\n=== ${zeroFood.length} ZERO-PRICE FOOD ITEMS (recipe_import) ===`);
  // does recipe report have a price/rate column? check header names
  const priceCols = (rcRows[4] || []).map((h, i) => ({ h: String(h || ''), i })).filter(c => /price|rate|mrp|amount|cost/i.test(c.h));
  console.log('recipe report price-ish columns:', JSON.stringify(priceCols));
  // sample a few zero-food items' full recipe rows
  zeroFood.slice(0, 10).forEach(name => {
    const r = rcRows.slice(5).find(x => norm(x[1]) === norm(name));
    console.log(`  ${name}: ${r ? JSON.stringify(r.slice(0, 6)) : 'not in recipe report'}`);
  });
  console.log('\nfull zero-food list:', zeroFood.join(' | '));
  db.close();
})();
