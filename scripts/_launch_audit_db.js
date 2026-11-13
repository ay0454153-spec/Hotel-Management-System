// Launch-readiness data audit on live hotel-deepali DB.
// Integrity, empty categories, unpriced rows, settings, tables, excise columns.
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const q = s => db.exec(s)[0]?.values || []
  const one = s => q(s)[0]?.[0]
  console.log('=== INTEGRITY ===')
  console.log('integrity_check:', q('PRAGMA integrity_check').slice(0, 3))
  console.log('fk violations:', one('SELECT COUNT(*) FROM pragma_foreign_key_list(0)') ?? 'n/a')
  console.log('schema_version:', q('PRAGMA user_version'))

  console.log('\n=== TABLES ===')
  const tcols = db.exec('PRAGMA table_info(tables)')[0].values.map(r => r[1])
  console.log('tables cols:', tcols.join(','))
  console.log('tables rows:', one('SELECT COUNT(*) FROM tables'))
  console.log('tables:', q(`SELECT * FROM tables LIMIT 15`).map(r => JSON.stringify(r)).join('\n  '))

  console.log('\n=== MENU/PRICES ===')
  console.log('menu rows:', one('SELECT COUNT(*) FROM menu_items'), '| unpriced:', one('SELECT COUNT(*) FROM menu_items WHERE price IS NULL OR price<=0'), '| unavailable:', one('SELECT COUNT(*) FROM menu_items WHERE is_available=0'))
  console.log('empty categories (0 items):', q('SELECT c.name FROM categories c WHERE NOT EXISTS(SELECT 1 FROM menu_items m WHERE m.category_id=c.id)').join(' | ') || 'none')
  console.log('menu rows w/o category:', one('SELECT COUNT(*) FROM menu_items WHERE category_id IS NULL'))
  console.log('menu pricelist tiers rows:', one('SELECT COUNT(*) FROM menu_item_prices'))

  console.log('\n=== STOCK ===')
  console.log('liq stocked items:', one('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1 AND (store_stock+counter_stock)>0'), '| zero:', one('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1 AND COALESCE(store_stock,0)+COALESCE(counter_stock,0)<=0'))
  console.log('counter_par set:', one('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1 AND counter_par>0'), '| pour_priority:', one('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1 AND pour_priority>0'))
  console.log('excise_class values:', q('SELECT excise_class, COUNT(*) FROM inventory_items WHERE is_liquor=1 GROUP BY excise_class').map(r => `${r[0]}:${r[1]}`).join(' | '))
  console.log('purchase/conversion set:', one('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1 AND conversion_qty IS NOT NULL AND conversion_qty>0'))

  console.log('\n=== SETTINGS/OPS ===')
  console.log('settings keys:', q('SELECT key FROM settings ORDER BY key').map(r => r[0]).join(', '))
  console.log('bills:', one('SELECT COUNT(*) FROM bills'), '| table status:', q("SELECT status, COUNT(*) FROM tables GROUP BY status").map(r => `${r[0]}:${r[1]}`).join(' | '))
  const ucols = db.exec('PRAGMA table_info(users)')[0].values.map(r => r[1])
  const uName = ucols.find(c => /name/i.test(c)) || ucols[0]
  console.log('users:', q(`SELECT ${uName}, role FROM users`).map(r => `${r[0]}(${r[1]})`).join(' | '))
  console.log('\n=== UNAVAILABLE ITEMS ===')
  q('SELECT name, price, peg_size_ml FROM menu_items WHERE is_available=0 ORDER BY name LIMIT 30').forEach(r => console.log(`  ${r[0]} Rs${r[1]} peg=${r[2]}`))
  db.close()
})
