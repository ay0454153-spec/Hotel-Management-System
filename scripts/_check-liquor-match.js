// Feasibility: can we UPDATE existing liquor items' prices to client
// prices + add missing? Depends on name-match rate old<->client.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');
const X = require('xlsx');

const DB_PATH = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'samindra.db');
const D = 'C:/Users/sachR/Downloads/';
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
// looser match: strip ml/parens/spaces to compare "Royal Stag 180ml" ~ "Royal Stag Barrel (180 Ml)"
const base = (s) => norm(s).replace(/\(.*?\)/g, '').replace(/\d+\s*ml/g, '').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  const db = new SQL.Database(fs.readFileSync(DB_PATH));
  const all = (s, p) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };

  // Client liquor items from recipe report
  const rmRows = X.utils.sheet_to_json(X.readFile(D + 'RawMaterial_Report_2026_09_16_04_28_06.xlsx').Sheets['Worksheet'], { header: 1 });
  const rmHdr = rmRows[4]; const col = n => rmHdr.indexOf(n);
  const LIQ = new Set(['whisky','strong beer','mild beer','wines','vodka','scotch','gin','rum','brandy','breezer']);
  const rmCat = {};
  rmRows.slice(5).forEach(r => { if (r[col('Name')]) rmCat[norm(r[col('Name')])] = r[col('Category')]; });

  const rcRows = X.utils.sheet_to_json(X.readFile(D + 'Recipe_Report_2026_09_16_04_28_17.xls').Sheets['Sheet1'], { header: 1 });
  const clientLiquor = [];
  rcRows.slice(5).forEach(r => {
    if (!r[1]) return;
    const rm = r[6]; // first ingredient
    if (rm && LIQ.has(norm(rmCat[norm(rm)]))) clientLiquor.push(String(r[1]).trim());
  });

  // Old liquor menu items in DB (is_liquor=1)
  const dbLiquor = all('SELECT id, name, price, peg_size_ml FROM menu_items WHERE is_liquor = 1');
  const dbLiquorNames = new Set(dbLiquor.map(r => norm(r[1])));
  const dbLiquorBase = {};
  dbLiquor.forEach(r => { (dbLiquorBase[base(r[1])] = dbLiquorBase[base(r[1])] || []).push(r); });

  // 1. exact name match
  const exactHit = clientLiquor.filter(n => dbLiquorNames.has(norm(n)));
  // 2. base-name match (brand without size)
  const baseHit = clientLiquor.filter(n => !dbLiquorNames.has(norm(n)) && dbLiquorBase[base(n)]);

  console.log(`client liquor items: ${clientLiquor.length}`);
  console.log(`old liquor menu_items in DB: ${dbLiquor.length}`);
  console.log(`\nEXACT name matches: ${exactHit.length}`);
  exactHit.slice(0, 15).forEach(n => console.log('  =', n));
  console.log(`\nBASE-name-only matches (same brand, diff size/name): ${baseHit.length}`);
  baseHit.slice(0, 15).forEach(n => console.log('  ~', n, '->', (dbLiquorBase[base(n)] || []).map(x => x[1]).join(', ')));
  const noMatch = clientLiquor.length - exactHit.length - baseHit.length;
  console.log(`\nNO match at all (new items to add): ${noMatch}`);

  // reverse: old items with no client counterpart
  const clientNames = new Set(clientLiquor.map(norm));
  const clientBases = new Set(clientLiquor.map(base));
  const oldOrphans = dbLiquor.filter(r => !clientNames.has(norm(r[1])) && !clientBases.has(base(r[1])));
  console.log(`\nold liquor items with NO client counterpart: ${oldOrphans.length}/${dbLiquor.length}`);
  oldOrphans.slice(0, 20).forEach(r => console.log('  -', r[1], '₹' + r[2]));

  // old inventory bottles vs client RMs
  const dbInv = all('SELECT id, name FROM inventory_items WHERE is_liquor = 1');
  const clientRmNames = new Set(Object.keys(rmCat).filter(n => LIQ.has(norm(rmCat[n]))));
  const invMatch = dbInv.filter(r => clientRmNames.has(norm(r[1])));
  console.log(`\nold liquor inventory (${dbInv.length}) matching client RM names: ${invMatch.length}`);
  dbInv.slice(0, 10).forEach(r => console.log('  old inv:', r[1], clientRmNames.has(norm(r[1])) ? 'MATCH' : 'no-match'));

  db.close();
})();
