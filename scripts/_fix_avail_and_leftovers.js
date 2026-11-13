// FIX #1: enable 15 master SKUs wrongly disabled + purge 14 non-master leftovers.
// Usage: node _fix_avail_and_leftovers.js [--apply]
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
const APPLY = process.argv.includes('--apply')

const ENABLE = [662, 738, 675, 737, 736, 671, 92, 759, 80, 760, 161, 721, 286, 282, 701]
const PURGE = [107, 257, 267, 94, 91, 82, 79, 162, 361, 287, 292, 307, 132, 327]

initSqlJs().then(SQL => {
  if (APPLY) fs.copyFileSync(DB, DB + '.avail.bak')
  const db = new SQL.Database(fs.readFileSync(DB))
  const run = s => { if (APPLY) db.run(s) }
  const hasCol = (t, c) => db.exec(`PRAGMA table_info(${t})`)[0].values.some(r => r[1] === c)

  for (const id of PURGE) {
    run(`UPDATE bill_items SET menu_item_id=NULL WHERE menu_item_id=${id}`)
    if (hasCol('order_items', 'menu_item_id')) run(`UPDATE order_items SET menu_item_id=NULL WHERE menu_item_id=${id}`)
    run(`DELETE FROM menu_item_prices WHERE menu_item_id=${id}`)
    run(`DELETE FROM menu_items WHERE id=${id}`)
  }
  run(`UPDATE menu_items SET is_available=1 WHERE id IN (${ENABLE.join(',')})`)

  const still = db.exec(`SELECT COUNT(*) FROM menu_items WHERE is_available=0`)[0].values[0][0]
  console.log(`enabled: ${ENABLE.length} | purged: ${PURGE.length} | still unavailable: ${still}`)
  if (APPLY) { fs.writeFileSync(DB, Buffer.from(db.export())); console.log('APPLIED — backup: ' + DB + '.avail.bak') }
  else console.log('DRY RUN')
  db.close()
})
