// Read-only: Master Delight family — menu prices, area tiers, MRP coverage.
const fs = require('fs'), os = require('os'), path = require('path');
const initSqlJs = require('sql.js');
const D = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'sarovar', 'samindra.db');

initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(D));
  const q = s => { const r = db.exec(s); return r.length ? r[0].values : [] };

  console.log('== menu_items matching *delight* / *master* ==');
  const mi = q(`SELECT mi.id, mi.name, mi.price, mi.peg_size_ml, mi.is_available, mi.inventory_item_id, c.name cat
    FROM menu_items mi LEFT JOIN categories c ON c.id=mi.category_id
    WHERE LOWER(mi.name) LIKE '%delight%' OR LOWER(mi.name) LIKE '%master%'
    ORDER BY mi.name`);
  for (const r of mi) {
    console.log(`  mi ${r[0]} | ${r[1]} | base ${r[2]} | peg ${r[3]} | avail ${r[4]} | inv ${r[5]} | cat ${r[6]}`);
    const tiers = q(`SELECT tier, price FROM menu_item_prices WHERE menu_item_id=${r[0]} ORDER BY tier`);
    console.log(`    tiers: ${tiers.map(t => t[0] + '=' + t[1]).join(' ') || '(none)'}`);
  }

  console.log('\n== linked inventory_items (delight/master) ==');
  const ii = q(`SELECT id, name, bottle_size_ml, mrp, cost_per_unit, category FROM inventory_items
    WHERE LOWER(name) LIKE '%delight%' OR LOWER(name) LIKE '%master%' ORDER BY name`);
  for (const r of ii) console.log(`  ii ${r[0]} | ${r[1]} | ${r[2]}ml | mrp ${r[3]} | cost ${r[4]} | ${r[5]}`);

  console.log('\n== what would each context charge for Master Delight 90 ==');
  const md = mi.find(r => /master delight 90/i.test(r[1]));
  if (md) {
    const t = Object.fromEntries(q(`SELECT tier, price FROM menu_item_prices WHERE menu_item_id=${md[0]}`).map(x => [x[0], x[1]]));
    const floorMap = { AC: 'ac', Counter: 'counter', Hut: 'hut', Lobby: 'lobby', Restaurant: 'restaurant' };
    for (const [f, tk] of Object.entries(floorMap)) {
      const exp = (t.mrp > 0) ? t.mrp : (t[tk] > 0 ? t[tk] : md[2]);
      console.log(`  ${f} → ${exp} (tier ${tk}=${t[tk] ?? 'none'}, base ${md[2]})`);
    }
    console.log(`  parcel → ${t.parcel > 0 ? t.parcel : md[2]} | mrp tier: ${t.mrp ?? 'none'}`);
  }
  db.close();
}).catch(e => { console.error('ERR', e); process.exit(1) });
