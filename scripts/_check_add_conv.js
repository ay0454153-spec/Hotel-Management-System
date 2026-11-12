// READ-ONLY: conventions for adding bottled SKUs — categories, inventory
// columns, and existing beer/breezer/water rows + Delight 90ml rates.
const fs = require('fs')
const path = require('path')
const os = require('os')
const initSqlJs = require('sql.js')

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')

initSqlJs().then(SQL => {
  const tmp = path.join(os.tmpdir(), 'sar-conv-' + Date.now() + '.db')
  fs.copyFileSync(DB, tmp)
  const db = new SQL.Database(fs.readFileSync(tmp))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }

  console.log('=== TABLES matching cat* ===')
  for (const t of all(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%cat%'`)) console.log(' ', t.name)

  console.log('=== CATEGORIES ===')
  for (const c of all(`SELECT * FROM categories ORDER BY id`))
    console.log(`  ${JSON.stringify(c)}`)

  console.log('\n=== inventory_items columns ===')
  for (const c of all(`PRAGMA table_info(inventory_items)`)) console.log(`  ${c.name} ${c.type}`)

  console.log('\n=== existing beer / breezer / water SKUs (name, unit, size, excise, pool) ===')
  for (const r of all(`SELECT id, name, category, unit, bottle_size_ml, case_size, excise_class, origin, current_stock, min_stock_level, is_liquor, is_parent_brand, parent_item_id
      FROM inventory_items WHERE name LIKE '%Kf%' OR name LIKE '%Kingfisher%' OR name LIKE '%Breezer%' OR name LIKE '%Budweiser%' OR name LIKE '%Corona%' OR name LIKE '%Water%' OR name LIKE '%Kinley%' OR name LIKE '%Bacardi%cranberry%' ORDER BY name LIMIT 40`))
    console.log(`  [${r.id}] ${r.name} | cat=${r.category} unit=${r.unit} btl=${r.bottle_size_ml} case=${r.case_size} exc=${r.excise_class}/${r.origin} stock=${r.current_stock} par=${r.is_parent_brand}/${r.parent_item_id}`)

  console.log('\n=== linked menu rows for those SKUs ===')
  for (const r of all(`SELECT m.id, m.name, m.price, m.peg_size_ml, m.category_id, m.inventory_item_id,
        (SELECT GROUP_CONCAT(tier||'='||price,';') FROM menu_item_prices p WHERE p.menu_item_id=m.id) tiers
      FROM menu_items m WHERE m.name LIKE '%Kf%' OR m.name LIKE '%Breezer%' OR m.name LIKE '%Budweiser%' OR m.name LIKE '%Corona%' OR m.name LIKE '%Water%' OR m.name LIKE '%Kinley%' ORDER BY m.name LIMIT 50`))
    console.log(`  [${r.id}] ${r.name} | base=${r.price} peg=${r.peg_size_ml} cat=${r.category_id} inv=${r.inventory_item_id} | ${r.tiers}`)

  console.log('\n=== DELIGHT rows (menu + tiers) ===')
  for (const r of all(`SELECT m.id, m.name, m.price, m.peg_size_ml, m.is_available,
        (SELECT GROUP_CONCAT(tier||'='||price,';') FROM menu_item_prices p WHERE p.menu_item_id=m.id) tiers
      FROM menu_items m WHERE m.name LIKE '%elight%' ORDER BY m.name`))
    console.log(`  [${r.id}] ${r.name} | base=${r.price} peg=${r.peg_size_ml} avail=${r.is_available} | ${r.tiers}`)

  db.close(); fs.unlinkSync(tmp)
}).catch(e => { console.log('ERR', e); process.exit(1) })
