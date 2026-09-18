// Fix zero-price items: (a) food items matched to menu-file prices,
// (b) 11 liquor items priced from cost (purchase price) per user call.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');
const X = require('xlsx');
const DB_PATH = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'samindra.db');
const D = 'C:/Users/sachR/Downloads/';
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

// item name -> menu price (verified against full menu list)
const FOOD_FIX = {
  'mutton handi (half)': 380, 'mutton handi (full)': 750,
  'gav chi handi half': 380, 'gav chi handi full': 750,   // Chicken Handi Gavran
  'chi handi half': 300, 'chi handi full': 600,           // Chicken Handi
  'chi masala': 150, 'gav chi masala': 180,               // Chicken Masala / Gavran
  'chi roast': 180, 'chi 65': 180, 'chi biryani': 200,
  'chi fried rice': 160, 'chi. noodle': 120, 'chi. chilly': 180,
  'chi triple fry rice': 210,                             // Chicken Tripal Shezwan Fry Rice
  'paneer matar masala': 150,
  'soyabean chilly (half)': 100, 'soyabean chilly (full)': 100,
  'soyabin masala': 100,                                  // Soyabean Masala
  'veg noodles': 130, 'boil eggs': 20,
  'nagali roasted papad': 20, 'nagali fry papad': 20, 'papad fry': 20,
  'chana masala': 100,                                    // Channa Masala (VEG BHAJI)
  'baingan masala': 100,                                  // Baigon Masala
  'green peas fry': 100,                                  // Green Peas Masala
};

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  const db = new SQL.Database(fs.readFileSync(DB_PATH));
  const all = (s, p) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };
  const one = (s, p) => { const v = all(s, p); return v.length ? v[0] : null; };

  db.run('BEGIN');
  // ---- food price fixes ----
  let foodFixed = 0, foodMissed = [];
  for (const [name, price] of Object.entries(FOOD_FIX)) {
    const row = one('SELECT id, price FROM menu_items WHERE lower(name)=? AND is_available=1', [name]);
    if (!row) { foodMissed.push(name); continue; }
    db.run('UPDATE menu_items SET price=? WHERE id=?', [price, row[0]]);
    foodFixed++;
  }

  // ---- liquor: price = cost (purchase price); peg = cost*qty/conv ----
  const rmWb = X.readFile(D + 'RawMaterial_Report_2026_09_16_04_28_06.xlsx');
  const rmRows = X.utils.sheet_to_json(rmWb.Sheets[rmWb.SheetNames[0]], { header: 1 });
  const rmHdr = rmRows[4]; const col = n => rmHdr.indexOf(n);
  const rmByName = {};
  rmRows.slice(5).forEach(r => { if (r[col('Name')]) rmByName[norm(r[col('Name')])] = { purch: +r[col('Purchase Price')] || 0, conv: +r[col('Conversion Qty')] || 0 }; });

  const rcRows = X.utils.sheet_to_json(X.readFile(D + 'Recipe_Report_2026_09_16_04_28_17.xls').Sheets['Sheet1'], { header: 1 });
  const ingByItem = {};
  rcRows.slice(5).forEach(r => { if (r[1]) ingByItem[norm(r[1])] = { rm: r[6], qty: +r[7] || 0, unit: r[8] }; });

  const zeroLiq = all("SELECT id, name, peg_size_ml, inventory_item_id FROM menu_items WHERE is_liquor=1 AND is_available=1 AND price=0");
  let liqFixed = 0;
  const liqPrices = [];
  for (const [id, name, pegMl, invId] of zeroLiq) {
    const ing = ingByItem[norm(name)];
    const rm = ing ? rmByName[norm(ing.rm)] : null;
    if (!rm || !(rm.purch > 0)) { console.log('  no cost for', name); continue; }
    const bottleMl = one('SELECT bottle_size_ml FROM inventory_items WHERE id=?', [invId]);
    const isPeg = pegMl && bottleMl && pegMl < bottleMl[0];
    const price = isPeg ? Math.round(rm.purch * pegMl / bottleMl[0]) : Math.round(rm.purch);
    db.run('UPDATE menu_items SET price=? WHERE id=?', [price, id]);
    liqPrices.push(`${name}=₹${price}`);
    liqFixed++;
  }
  db.run('COMMIT');

  console.log(`food priced: ${foodFixed}/${Object.keys(FOOD_FIX).length} | missed: ${foodMissed.join(', ') || 'none'}`);
  console.log(`liquor priced from cost: ${liqFixed}`);
  liqPrices.forEach(p => console.log('  ', p));
  console.log('\nremaining ₹0 available items:', one("SELECT COUNT(*) FROM menu_items WHERE is_available=1 AND price=0")[0]);
  console.log('  food:', one("SELECT COUNT(*) FROM menu_items WHERE is_available=1 AND price=0 AND is_liquor=0")[0]);
  console.log('  liquor:', one("SELECT COUNT(*) FROM menu_items WHERE is_available=1 AND price=0 AND is_liquor=1")[0]);
  fs.writeFileSync(DB_PATH, Buffer.from(db.export()));
  console.log('DB WRITTEN');
  db.close();
})();
