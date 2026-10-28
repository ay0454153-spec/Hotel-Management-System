// Read-only verify: post-install DB state for the Godown purchase flow.
const fs = require('fs')
const path = require('path')
const init = require('sql.js')
init().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')))
  const q = s => { const r = db.exec(s); return r[0] ? r[0].values.map(v => Object.fromEntries(r[0].columns.map((c, i) => [c, v[i]]))) : [] }
  console.log('schema_version:', JSON.stringify(q('SELECT MAX(version) v FROM schema_version')))
  console.log('ordered_qty col:', JSON.stringify(q("SELECT name FROM pragma_table_info('purchase_items') WHERE name='ordered_qty'")))
  console.log('mrp>0:', JSON.stringify(q('SELECT COUNT(*) n FROM inventory_items WHERE is_liquor=1 AND mrp>0')))
  console.log('case_size>0:', JSON.stringify(q('SELECT COUNT(*) n FROM inventory_items WHERE is_liquor=1 AND case_size>0')))
  console.log('recent purchases:', JSON.stringify(q('SELECT id,status,tp_number,excise_exempt FROM purchases ORDER BY id DESC LIMIT 5')))
  console.log('draft items sample:', JSON.stringify(q('SELECT id,purchase_id,quantity,ordered_qty FROM purchase_items ORDER BY id DESC LIMIT 5')))
})
