// Read-only: identify the exact 'Master Delight 90' row + full family MRP check.
const fs = require('fs'), os = require('os'), path = require('path');
const initSqlJs = require('sql.js');
const D = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'sarovar', 'samindra.db');

initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(D));
  const q = s => { const r = db.exec(s); return r.length ? r[0].values : [] };

  console.log('== all menu rows named like Master Delight 90 ==');
  for (const v of q(`SELECT mi.id, mi.name, mi.price, mi.peg_size_ml, mi.is_available, mi.inventory_item_id, c.name, mi.import_source
    FROM menu_items mi LEFT JOIN categories c ON c.id=mi.category_id
    WHERE LOWER(mi.name) LIKE '%delight%' ORDER BY mi.name`)) {
    const tiers = q(`SELECT tier, price FROM menu_item_prices WHERE menu_item_id=${v[0]} ORDER BY tier`);
    console.log(`  mi ${v[0]} | '${v[1]}' | price ${v[2]} | peg ${v[3]} | avail ${v[4]} | inv ${v[5]} | ${v[6]} | src ${v[7]}`);
    console.log(`      ${tiers.map(t => t[0] + '=' + t[1]).join(' ') || '(no tiers)'}`);
  }

  console.log('\n== menu rows priced 80 (hunt the shown value) ==');
  for (const v of q("SELECT id, name, price, peg_size_ml, inventory_item_id FROM menu_items WHERE price=80 AND LOWER(name) LIKE '%master%'"))
    console.log('  ' + v.join(' | '));

  console.log('\n== inventory mrp for delight family ==');
  for (const v of q("SELECT id, name, bottle_size_ml, mrp FROM inventory_items WHERE LOWER(name) LIKE '%delight%' ORDER BY name"))
    console.log('  ' + v.join(' | '));

  console.log('\n== MRP coverage: liquor menu items, sealed vs peg ==');
  console.log('  sealed WITH mrp tier:', q("SELECT COUNT(*) FROM menu_items mi JOIN inventory_items ii ON mi.inventory_item_id=ii.id WHERE ii.is_liquor=1 AND (mi.peg_size_ml IS NULL OR mi.peg_size_ml=0) AND EXISTS (SELECT 1 FROM menu_item_prices p WHERE p.menu_item_id=mi.id AND p.tier='mrp' AND p.price>0)")[0][0]);
  console.log('  sealed WITHOUT mrp tier:', q("SELECT COUNT(*) FROM menu_items mi JOIN inventory_items ii ON mi.inventory_item_id=ii.id WHERE ii.is_liquor=1 AND (mi.peg_size_ml IS NULL OR mi.peg_size_ml=0) AND NOT EXISTS (SELECT 1 FROM menu_item_prices p WHERE p.menu_item_id=mi.id AND p.tier='mrp' AND p.price>0)")[0][0]);
  console.log('  inventory mrp populated:', q("SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1 AND mrp>0")[0][0], 'of', q("SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1")[0][0]);

  console.log('\n== sealed items missing mrp tier but having inventory mrp (auto-mirror covers) ==');
  console.log('  count:', q(`SELECT COUNT(*) FROM menu_items mi JOIN inventory_items ii ON mi.inventory_item_id=ii.id
    WHERE ii.is_liquor=1 AND (mi.peg_size_ml IS NULL OR mi.peg_size_ml=0) AND ii.mrp>0
    AND NOT EXISTS (SELECT 1 FROM menu_item_prices p WHERE p.menu_item_id=mi.id AND p.tier='mrp' AND p.price>0)`)[0][0]);
  db.close();
}).catch(e => { console.error('ERR', e); process.exit(1) });
