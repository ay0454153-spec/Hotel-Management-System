// Schema probe for the sales-return plan — bill_items granularity,
// stock_movements linkage, payment statuses, existing return-ish tables.
const fs = require('fs')
const os = require('os')
const path = require('path')
const initSqlJs = require('sql.js')

async function main() {
  const SQL = await initSqlJs()
  const dbPath = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'sarovar', 'samindra.db')
  const db = new SQL.Database(fs.readFileSync(dbPath))
  const run = (q, p = []) => {
    const s = db.prepare(q); s.bind(p); const rows = []
    while (s.step()) rows.push(s.getAsObject()); s.free(); return rows
  }

  for (const t of ['bill_items', 'stock_movements', 'payments', 'orders', 'order_items', 'bills', 'menu_items', 'inventory_items']) {
    const cols = run(`PRAGMA table_info(${t})`).map(c => c.name)
    console.log(`\n=== ${t} ===\n  ${cols.join(', ')}`)
  }

  console.log('\nmovement_types in use:', run('SELECT DISTINCT movement_type FROM stock_movements').map(r => r.movement_type).join(', '))
  console.log('reference_types in use:', run('SELECT DISTINCT reference_type FROM stock_movements').map(r => r.reference_type).join(', '))
  console.log('payment statuses:', run('SELECT DISTINCT status FROM payments').map(r => r.status).join(', '))
  console.log('return-ish tables:', run("SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE '%return%' OR name LIKE '%refund%' OR name LIKE '%credit%')").map(r => r.name).join(', ') || 'none')
  console.log('bill_item_id links present:', run('SELECT COUNT(*) c FROM stock_movements WHERE bill_item_id IS NOT NULL')[0].c)
  console.log('schema version:', run('SELECT MAX(version) v FROM schema_version')[0]?.v)

  // Barcode/shortcode on menu_items or inventory_items?
  const miCols = run('PRAGMA table_info(menu_items)').map(c => c.name)
  const iiCols = run('PRAGMA table_info(inventory_items)').map(c => c.name)
  console.log('\nbarcode-ish menu_items cols:', miCols.filter(c => /bar|code|sku|scan/i.test(c)).join(',') || 'none')
  console.log('barcode-ish inventory cols:', iiCols.filter(c => /bar|code|sku|scan/i.test(c)).join(',') || 'none')
  for (const c of miCols.filter(c => /bar|code|sku|scan/i.test(c))) {
    console.log(`  menu_items.${c} sample:`, run(`SELECT ${c} v, COUNT(*) n FROM menu_items WHERE ${c} IS NOT NULL AND ${c} != '' GROUP BY ${c} LIMIT 5`))
  }
  for (const c of iiCols.filter(c => /bar|code|sku|scan/i.test(c))) {
    console.log(`  inventory_items.${c} sample:`, run(`SELECT ${c} v, COUNT(*) n FROM inventory_items WHERE ${c} IS NOT NULL AND ${c} != '' GROUP BY ${c} LIMIT 5`))
  }

  db.close()
}
main().catch(e => { console.error('FATAL', e); process.exit(1) })
