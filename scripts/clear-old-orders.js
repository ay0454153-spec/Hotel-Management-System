const path = require('path')
const fs = require('fs')
const initSqlJs = require('sql.js')

async function main() {
  const dbPath = path.join(
    process.env.APPDATA,
    'samindra',
    'samindra.db'
  )

  console.log('DB path:', dbPath)
  const dbBuffer = fs.readFileSync(dbPath)
  const SQL = await initSqlJs()
  const db = new SQL.Database(dbBuffer)

  // Show current state before cleanup
  console.log('\n=== BEFORE CLEANUP ===')
  const ordersCount = db.exec('SELECT COUNT(*) as c FROM orders')
  console.log('Orders:', ordersCount.length > 0 && ordersCount[0].values ? ordersCount[0].values[0][0] : 0)
  
  const orderStatuses = db.exec('SELECT status, COUNT(*) as c FROM orders GROUP BY status')
  console.log('Order statuses:', orderStatuses.length > 0 && orderStatuses[0].values ? orderStatuses[0].values : [])
  
  const tableStatuses = db.exec('SELECT status, COUNT(*) as c FROM tables GROUP BY status')
  console.log('Table statuses:', tableStatuses.length > 0 && tableStatuses[0].values ? tableStatuses[0].values : [])

  // Delete all operational/test data
  // Delete bar order items first
  const stmt1 = db.prepare('DELETE FROM bar_order_items')
  stmt1.run()
  stmt1.free()
  console.log('Deleted bar_order_items')

  // Delete bar orders
  const stmt2 = db.prepare('DELETE FROM bar_orders')
  stmt2.run()
  stmt2.free()
  console.log('Deleted bar_orders')

  // Delete KOT items
  const stmt3 = db.prepare('DELETE FROM kot_items')
  stmt3.run()
  stmt3.free()
  console.log('Deleted kot_items')

  // Delete KOT tickets
  const stmt4 = db.prepare('DELETE FROM kot_tickets')
  stmt4.run()
  stmt4.free()
  console.log('Deleted kot_tickets')

  // Delete order items
  const stmt5 = db.prepare('DELETE FROM order_items')
  stmt5.run()
  stmt5.free()
  console.log('Deleted order_items')

  // Delete all orders
  const stmt6 = db.prepare('DELETE FROM orders')
  stmt6.run()
  stmt6.free()
  console.log('Deleted orders')

  // Delete bills
  const stmt7 = db.prepare('DELETE FROM bills')
  stmt7.run()
  stmt7.free()
  console.log('Deleted bills')

  // Delete stock movements
  const stmt8 = db.prepare('DELETE FROM stock_movements')
  stmt8.run()
  stmt8.free()
  console.log('Deleted stock_movements')

  // Delete shifts
  const stmt9 = db.prepare('DELETE FROM shifts')
  stmt9.run()
  stmt9.free()
  console.log('Deleted shifts')

  // Clear active shift
  const stmt10 = db.prepare("UPDATE settings SET value='' WHERE key='active_shift_id'")
  stmt10.run()
  stmt10.free()
  console.log('Cleared active_shift_id')

  // Reset all tables to available
  const stmt11 = db.prepare("UPDATE tables SET status='available'")
  stmt11.run()
  stmt11.free()
  console.log('Reset all tables to available')

  // Reset counter stock to 0
  const stmt12 = db.prepare('UPDATE inventory_items SET counter_stock=0')
  stmt12.run()
  stmt12.free()
  console.log('Reset counter_stock to 0')

  // Verify after cleanup
  console.log('\n=== AFTER CLEANUP ===')
  const afterOrdersCount = db.exec('SELECT COUNT(*) as c FROM orders')
  console.log('Orders:', afterOrdersCount.length > 0 && afterOrdersCount[0].values ? afterOrdersCount[0].values[0][0] : 0)
  
  const afterTableStatuses = db.exec('SELECT status, COUNT(*) as c FROM tables GROUP BY status')
  console.log('Table statuses:', afterTableStatuses.length > 0 && afterTableStatuses[0].values ? afterTableStatuses[0].values : [])
  
  const tablesCount = db.exec('SELECT COUNT(*) as c FROM tables')
  console.log('Tables count:', tablesCount.length > 0 && tablesCount[0].values ? tablesCount[0].values[0][0] : 0)
  
  const menuItemsCount = db.exec('SELECT COUNT(*) as c FROM menu_items')
  console.log('Menu items:', menuItemsCount.length > 0 && menuItemsCount[0].values ? menuItemsCount[0].values[0][0] : 0)
  
  const inventoryItemsCount = db.exec('SELECT COUNT(*) as c FROM inventory_items')
  console.log('Inventory items:', inventoryItemsCount.length > 0 && inventoryItemsCount[0].values ? inventoryItemsCount[0].values[0][0] : 0)
  
  const usersCount = db.exec('SELECT COUNT(*) as c FROM users')
  console.log('Users:', usersCount.length > 0 && usersCount[0].values ? usersCount[0].values[0][0] : 0)

  // Save changes back to file
  const data = db.export()
  const buffer = Buffer.from(data)
  fs.writeFileSync(dbPath, buffer)

  db.close()
  console.log('\nCleanup complete.')
}

main().catch(console.error)
