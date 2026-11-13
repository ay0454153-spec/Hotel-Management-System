// Probe: would the new deniedPriceOverride gate block a merge on the live
// sarovar DB? Replays rateFlags per order item the way orders:addItems now
// does, and lists users/roles for the actor check.
const fs = require('fs')
const path = require('path')
const os = require('os')
const initSqlJs = require('sql.js')

async function main() {
  const SQL = await initSqlJs()
  const dbPath = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'sarovar', 'samindra.db')
  console.log('DB:', dbPath)
  const db = new SQL.Database(fs.readFileSync(dbPath))
  const run = (q, p = []) => {
    const s = db.prepare(q); s.bind(p); const rows = []
    while (s.step()) rows.push(s.getAsObject()); s.free(); return rows
  }

  console.log('\n=== USERS ===')
  run("SELECT id, name, role, is_active FROM users").forEach(u =>
    console.log(`  ${u.name} role=${u.role} active=${u.is_active}`))

  console.log('\n=== TABLES (status/merge) ===')
  run("SELECT id, table_number, status, merged_into FROM tables ORDER BY table_number")
    .forEach(t => console.log(`  ${t.table_number} id=${t.id} ${t.status}${t.merged_into ? ` -> host#${t.merged_into}` : ''}`))

  console.log('\n=== ACTIVE ORDERS + ITEM PRICE FLAGS ===')
  const orders = run("SELECT id, table_id, status FROM orders WHERE status IN ('open','held','billed') ORDER BY table_id")
  for (const o of orders) {
    const tbl = run('SELECT table_number FROM tables WHERE id=?', [o.table_id])[0]
    console.log(`  order#${o.id} table=${tbl?.table_number || o.table_id} status=${o.status}`)
    const items = run('SELECT id, menu_item_id, item_name, quantity, unit_price, price_overridden FROM order_items WHERE order_id=?', [o.id])
    for (const i of items) {
      // Replay electron/utils/rateFlags.js logic
      let flag = 0, why = 'on-list'
      const menu = i.menu_item_id != null
        ? run('SELECT price FROM menu_items WHERE id=?', [i.menu_item_id])[0] : null
      if (i.unit_price == null) { flag = 0; why = 'no price' }
      else {
        const p = Number(i.unit_price)
        if (!menu) { flag = 1; why = 'NO MENU ROW -> off-list' }
        else {
          const menuPrice = Number(menu.price)
          const tiers = run('SELECT price FROM menu_item_prices WHERE menu_item_id=?', [i.menu_item_id])
          const onTier = tiers.some(t => Number(t.price) === p)
          if (p === menuPrice) { why = 'menu price' }
          else if (onTier) { why = 'tier price' }
          else { flag = 1; why = `OFF-LIST (menu=₹${menuPrice}, tiers=[${tiers.map(t => t.price).join(',')}])` }
        }
      }
      console.log(`    item#${i.id} ${i.quantity}x "${i.item_name}" @₹${i.unit_price} mid=${i.menu_item_id} stored_override=${i.price_overridden} -> flag=${flag} ${why}`)
    }
  }

  console.log('\n=== BILLS on these tables (non-voided) ===')
  run(`SELECT b.id, b.bill_number, b.grand_total, b.is_voided, b.paid_amount, o.table_id, t.table_number
       FROM bills b JOIN orders o ON o.id=b.order_id LEFT JOIN tables t ON t.id=o.table_id
       WHERE (b.is_voided IS NULL OR b.is_voided=0) ORDER BY b.id DESC LIMIT 15`)
    .forEach(b => console.log(`  ${b.bill_number} table=${b.table_number} total=${b.grand_total} paid=${b.paid_amount}`))

  db.close()
}
main().catch(e => { console.error('FATAL', e); process.exit(1) })
