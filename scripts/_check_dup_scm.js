// Inspect dup SCM holders + non-master extras remaining.
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const q = s => db.exec(s)[0]?.values || []
  console.log('-- dup SCM holders --')
  q(`SELECT scm_item_code,id,name,bottle_size_ml FROM inventory_items
     WHERE scm_item_code IN (SELECT scm_item_code FROM inventory_items WHERE scm_item_code IS NOT NULL
       GROUP BY scm_item_code HAVING COUNT(*)>1) ORDER BY scm_item_code`)
    .forEach(r => console.log(`  ${r[0]} | #${r[1]} "${r[2]}" ${r[3]}`))
  console.log('-- items missing supplier/scm/mrp (likely extras) --')
  q(`SELECT id,name,bottle_size_ml,scm_item_code,mrp,preferred_supplier_id FROM inventory_items
     WHERE is_liquor=1 AND (preferred_supplier_id IS NULL OR scm_item_code IS NULL OR mrp IS NULL) ORDER BY name`)
    .forEach(r => console.log(`  #${r[0]} "${r[1]}" ${r[2]} scm=${r[3]} mrp=${r[4]} sup=${r[5]}`))
  db.close()
})
