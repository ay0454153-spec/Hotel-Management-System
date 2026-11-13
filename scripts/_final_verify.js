// Final production verify: counts, dup SCMs, missing scm/mrp, dangling links.
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const q = s => db.exec(s)[0]?.values || []
  console.log('liquor inv:', q('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1'))
  console.log('menu_items:', q('SELECT COUNT(*) FROM menu_items'))
  console.log('dup SCM codes:', q('SELECT scm_item_code, COUNT(*) FROM inventory_items WHERE scm_item_code IS NOT NULL GROUP BY scm_item_code HAVING COUNT(*)>1'))
  console.log('liq w/o scm:', q("SELECT id,name FROM inventory_items WHERE is_liquor=1 AND (scm_item_code IS NULL OR TRIM(scm_item_code)='')"))
  console.log('liq w/o mrp:', q('SELECT id,name FROM inventory_items WHERE is_liquor=1 AND (mrp IS NULL OR mrp=0)'))
  console.log('dangling menu->inv links:', q('SELECT COUNT(*) FROM menu_items m WHERE m.inventory_item_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM inventory_items i WHERE i.id=m.inventory_item_id)'))
  console.log('menu rows w/o price:', q('SELECT COUNT(*) FROM menu_items WHERE price IS NULL OR price<=0'))
  console.log('liq w/o supplier link:', q('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1 AND preferred_supplier_id IS NULL'))
  db.close()
})
