// Remaining linkage checks: register tables, name sync sample, seq rows detail.
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const q = s => db.exec(s)[0]?.values || []
  console.log('=== REGISTER TABLES ===')
  q("SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE '%register%' OR name LIKE '%daily%' OR name LIKE '%verif%')")
    .forEach(r => { const cnt = db.exec(`SELECT COUNT(*) FROM ${r[0]}`)[0].values[0][0]; console.log(`  ${r[0]}: ${cnt}`) })
  console.log('\n=== SEQ ROWS DETAIL ===')
  const scols = db.exec('PRAGMA table_info(bill_sequences)')[0].values.map(r => r[1])
  console.log('cols:', scols.join(','))
  q('SELECT * FROM bill_sequences').forEach(r => console.log('  ' + JSON.stringify(r)))
  console.log('\n=== NAME SYNC ===')
  console.log('-- peg rows vs bottle inv name (first 10) --')
  q(`SELECT m.name, i.name FROM menu_items m JOIN inventory_items i ON i.id=m.inventory_item_id
     WHERE m.peg_size_ml IS NOT NULL AND m.peg_size_ml < i.bottle_size_ml LIMIT 10`)
    .forEach(r => console.log(`  peg "${r[0]}" <- "${r[1]}"`))
  console.log('\n-- inv display_name vs name mismatches (liq) --')
  console.log(q(`SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1 AND display_name IS NOT NULL AND name!=display_name`)[0])
  db.close()
})
