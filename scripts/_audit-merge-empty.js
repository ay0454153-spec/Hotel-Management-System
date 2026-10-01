// Read-only audit: why did merge report "Nothing to merge" on occupied tables?
// Runs the EXACT SQL used by orders:getTableOrders + billing:getTableBills
// against the active client DB and prints raw results.
const path = require('path')
const fs = require('fs')
const initSqlJs = require('sql.js')

// The running app resolved to the ROOT db (verified via LastWriteTime).
const dbPath = path.join(process.env.APPDATA, 'samindra', 'samindra.db')

const run = (db, sql, params) => {
  try {
    const stmt = db.prepare(sql)
    stmt.bind(params)
    const rows = []
    while (stmt.step()) rows.push(stmt.getAsObject())
    stmt.free()
    return rows
  } catch (e) {
    return { ERROR: e.message }
  }
}

const GET_TABLE_ORDERS_SQL = `
  SELECT o.id as order_id, o.status as order_status, o.order_type,
    o.customer_name, o.created_at,
    b.id as bill_id, b.bill_number, b.grand_total, b.paid_at,
    b.payment_method, b.khata_status, b.is_voided,
    COALESCE((SELECT SUM(p.amount) FROM payments p
              WHERE p.bill_id = b.id AND p.status = 'completed'), 0) as paid_amount,
    (SELECT COALESCE(SUM(oi.quantity * oi.unit_price), 0)
       FROM order_items oi WHERE oi.order_id = o.id) as order_total
  FROM orders o
  LEFT JOIN bills b ON b.order_id = o.id AND b.is_voided = 0
  WHERE o.table_id = ?
    AND o.status IN ('open','held','billed')
  ORDER BY o.created_at DESC
`
const GET_TABLE_BILLS_SQL = `
  SELECT b.id as bill_id, b.bill_number, b.grand_total, b.paid_at,
    b.payment_method, b.khata_status, b.khata_customer_name,
    b.is_voided, b.billed_at,
    o.id as order_id, o.status as order_status, o.customer_name,
    COALESCE((SELECT SUM(p.amount) FROM payments p
              WHERE p.bill_id = b.id AND p.status = 'completed'), 0) as paid_amount
  FROM bills b
  JOIN orders o ON b.order_id = o.id
  WHERE o.table_id = ?
    AND o.status = 'billed'
    AND b.is_voided = 0
  ORDER BY b.id DESC
`

async function main() {
  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(dbPath))
  console.log('DB:', dbPath)

  const tables = run(db, 'SELECT id, table_number, status, floor_name FROM tables ORDER BY id', [])
  console.log('CANCELLED ORDERS:', JSON.stringify(run(db, "SELECT id,table_id,status,updated_at FROM orders WHERE status='cancelled' ORDER BY id DESC LIMIT 10", [])))
  console.log('ORDER 87:', JSON.stringify(run(db, 'SELECT * FROM orders WHERE id=87', [])))
  console.log('ORDER 87 ITEMS:', JSON.stringify(run(db, 'SELECT item_name,quantity,unit_price FROM order_items WHERE order_id=87', [])))
  console.log('G3 TABLE:', JSON.stringify(run(db, 'SELECT id,table_number,status FROM tables WHERE id=19', [])))
  console.log('ACTIVE ORDERS ON 19:', JSON.stringify(run(db, "SELECT id,status FROM orders WHERE table_id=19 AND status IN ('open','held','billed')", [])))
  console.log('ORDERS TOUCHED SINCE 23:00:', JSON.stringify(run(db, "SELECT id,table_id,status,updated_at FROM orders WHERE updated_at >= '2026-09-30 23:00' ORDER BY id DESC", [])))
  console.log('ORDER 88 ITEMS:', JSON.stringify(run(db, 'SELECT item_name,quantity,unit_price FROM order_items WHERE order_id=88', [])))
  console.log('ORDER 89:', JSON.stringify(run(db, 'SELECT * FROM orders WHERE id=89', [])))
  console.log('ORDER 89 ITEMS:', JSON.stringify(run(db, 'SELECT item_name,quantity,unit_price FROM order_items WHERE order_id=89', [])))
  console.log('BUSY TABLES:', JSON.stringify(run(db, "SELECT id,table_number,status FROM tables WHERE status!='available' ORDER BY id", [])))
  // exact orders:getById SQL
  const byId = run(db, `SELECT o.*, t.table_number, t.floor_name, u.name as user_name
    FROM orders o LEFT JOIN tables t ON o.table_id=t.id LEFT JOIN users u ON o.user_id=u.id WHERE o.id=?`, [3])
  console.log('getById(3):', JSON.stringify(byId).slice(0, 400))
  const orders = run(db, 'SELECT id, table_id, status, order_type, created_at FROM orders ORDER BY id DESC LIMIT 30', [])
  const bills = run(db, 'SELECT id, order_id, bill_number, grand_total, is_voided, paid_at FROM bills ORDER BY id DESC LIMIT 15', [])

  console.log('\n=== TABLES ===')
  tables.forEach(t => console.log(`  T#${t.table_number} id=${t.id} status=${t.status}`))
  console.log('\n=== ORDERS (latest 30) ===')
  orders.forEach(o => console.log(`  order#${o.id} table=${o.table_id} status=${o.status} type=${o.order_type} at=${o.created_at}`))
  console.log('\n=== BILLS (latest 15) ===')
  bills.forEach(b => console.log(`  ${b.bill_number} id=${b.bill_id || b.id} order=${b.order_id} total=${b.grand_total} voided=${b.is_voided} paid=${b.paid_at || '-'}`))

  for (const t of tables) {
    if (t.status === 'available') continue
    console.log(`\n=== TABLE ${t.table_number} (id=${t.id}, status=${t.status}) ===`)
    const oRows = run(db, GET_TABLE_ORDERS_SQL, [t.id])
    console.log('  getTableOrders →', JSON.stringify(oRows, null, 1))
    const bRows = run(db, GET_TABLE_BILLS_SQL, [t.id])
    console.log('  getTableBills  →', JSON.stringify(bRows, null, 1))
  }
  db.close()
}
main().catch(e => { console.error('FATAL:', e); process.exit(1) })
