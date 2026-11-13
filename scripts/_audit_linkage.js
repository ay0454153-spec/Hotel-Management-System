// LINKAGE AUDIT: peg->bottle coverage, stock pools, bill seq, register,
// and name-consistency between menu row names / inv display names.
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const q = s => db.exec(s)[0]?.values || []
  const one = s => q(s)[0]?.[0]

  console.log('=== PEG -> BOTTLE LINKAGE ===')
  console.log('menu rows w/ peg:', one('SELECT COUNT(*) FROM menu_items WHERE peg_size_ml IS NOT NULL'))
  console.log('pegs w/o inv link:', one('SELECT COUNT(*) FROM menu_items WHERE peg_size_ml IS NOT NULL AND inventory_item_id IS NULL'))
  console.log('peg->bottle inv links:', one('SELECT COUNT(*) FROM menu_items WHERE inventory_item_id IS NOT NULL'))
  console.log('-- pegs linked to inv w/ is_liquor!=1 or missing:', one(`SELECT COUNT(*) FROM menu_items m JOIN inventory_items i ON i.id=m.inventory_item_id WHERE i.is_liquor!=1`))

  console.log('\n=== STOCK POOLS / MOVEMENTS ===')
  console.log('movement types:', q('SELECT movement_type, COUNT(*) FROM stock_movements GROUP BY movement_type').map(r => `${r[0]}:${r[1]}`).join(' | '))
  console.log('reasons:', q('SELECT reason, COUNT(*) FROM stock_movements GROUP BY reason ORDER BY COUNT(*) DESC LIMIT 10').map(r => `${r[0]}:${r[1]}`).join(' | '))
  console.log('last 5 movements:', q('SELECT inventory_item_id, movement_type, quantity, reason FROM stock_movements ORDER BY rowid DESC LIMIT 5').map(r => JSON.stringify(r)).join('\n  '))

  console.log('\n=== BILL NUMBERING ===')
  console.log('bill_sequences:', q('SELECT * FROM bill_sequences').map(r => JSON.stringify(r)).join(' | '))
  console.log('last 5 bills:', q('SELECT id, bill_no, bill_number, status FROM bills ORDER BY id DESC LIMIT 5').map(r => JSON.stringify(r)).join('\n  '))

  console.log('\n=== DAILY REGISTER / VERIFICATION ===')
  for (const t of ['daily_register_items', 'daily_stock_verifications', 'excise_stock_registers', 'daily_stock_entries'])
    try { console.log(`${t}:`, one(`SELECT COUNT(*) FROM ${t}`)) } catch { console.log(`${t}: no table`) }
  console.log('register tables:', q("SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE '%register%' OR name LIKE '%daily%')").map(r => r[0]).join(' | '))

  console.log('\n=== NAME SYNC (menu vs inv display) ===')
  console.log('liq inv w/ display_name:', one('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1 AND display_name IS NOT NULL'))
  console.log('bottle menu rows name != any inv display:', q(`SELECT COUNT(*) FROM menu_items m WHERE m.peg_size_ml IS NULL OR m.peg_size_ml=(SELECT bottle_size_ml FROM inventory_items i WHERE i.id=m.inventory_item_id)`))
  console.log('-- peg rows whose name brand != bottle name (sample):')
  q(`SELECT m.name, i.name FROM menu_items m JOIN inventory_items i ON i.id=m.inventory_item_id
     WHERE m.peg_size_ml IS NOT NULL AND m.peg_size_ml < i.bottle_size_ml LIMIT 8`)
    .forEach(r => console.log(`  peg "${r[0]}" <- "${r[1]}"`))
  db.close()
})
