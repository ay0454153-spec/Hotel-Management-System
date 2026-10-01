const fs = require('fs')
const path = require('path')
const os = require('os')
const initSqlJs = require('sql.js')

async function main() {
  const SQL = await initSqlJs()
  const dbPath = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'samindra.db')
  const db = new SQL.Database(fs.readFileSync(dbPath))
  const run = (q, p = []) => {
    const s = db.prepare(q); s.bind(p); const rows = []
    while (s.step()) rows.push(s.getAsObject()); s.free(); return rows
  }

  console.log('=== ALL ACTIVE ORDERS (open/held/billed) with items ===')
  const orders = run("SELECT id, table_id, status, order_type, created_at, updated_at FROM orders WHERE status IN ('open','held','billed') ORDER BY id")
  for (const o of orders) {
    const items = run('SELECT item_name, quantity, unit_price FROM order_items WHERE order_id=?', [o.id])
    const tot = items.reduce((a, i) => a + i.quantity * i.unit_price, 0)
    console.log(`  order#${o.id} table=${o.table_id} ${o.status} created=${o.created_at} upd=${o.updated_at} items=${items.length} total=${tot}`)
    items.forEach(i => console.log(`      ${i.quantity}x ${i.item_name} @${i.unit_price}`))
  }

  console.log('=== BILLS (latest 10) ===')
  run('SELECT id, order_id, bill_number, grand_total, is_voided, paid_at FROM bills ORDER BY id DESC LIMIT 10')
    .forEach(b => console.log(`  bill#${b.id} ${b.bill_number} order=${b.order_id} total=${b.grand_total} voided=${b.is_voided} paid=${b.paid_at}`))

  console.log('=== SCHEMA ===')
  console.log('  version:', run('SELECT MAX(version) v FROM schema_version')[0]?.v,
    '| merged_into column:', run('PRAGMA table_info(tables)').some(c => c.name === 'merged_into'))

  console.log('=== TABLES ===')
  const hasMerge = run('PRAGMA table_info(tables)').some(c => c.name === 'merged_into')
  run(`SELECT id, table_number, status${hasMerge ? ', merged_into' : ''} FROM tables ORDER BY id`)
    .forEach(t => console.log(`  ${t.table_number} id=${t.id} ${t.status}${t.merged_into ? ` -> merged into #${t.merged_into}` : ''}`))

  db.close()
}
main().catch(e => { console.error('FATAL', e); process.exit(1) })
