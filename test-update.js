const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');

const dbPath = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'samindra.db');
const dbBuffer = fs.readFileSync(dbPath);

initSqlJs().then(SQL => {
  const db = new SQL.Database(dbBuffer);

  console.log('=== TESTING UPDATE STATEMENTS ===\n');

  // Test 1: Check current state
  console.log('--- CURRENT STATE ---');
  const orderStmt = db.prepare('SELECT * FROM orders WHERE id = 47');
  orderStmt.step();
  const order = orderStmt.getAsObject();
  orderStmt.free();
  console.log('Order 47:', JSON.stringify(order, null, 2));

  const tableStmt = db.prepare('SELECT * FROM tables WHERE id = 2');
  tableStmt.step();
  const table = tableStmt.getAsObject();
  tableStmt.free();
  console.log('Table 2:', JSON.stringify(table, null, 2));

  // Test 2: Try to update order status
  console.log('\n--- TEST ORDER UPDATE ---');
  try {
    db.run('BEGIN TRANSACTION');
    const orderUpdateStmt = db.prepare(`
      UPDATE orders
      SET status = 'paid',
          updated_at = datetime('now','localtime')
      WHERE id = 47
    `);
    const result = orderUpdateStmt.run();
    orderUpdateStmt.free();
    console.log('Order update result:', result);
    db.run('COMMIT');
    
    // Check if it worked
    const checkOrderStmt = db.prepare('SELECT status FROM orders WHERE id = 47');
    checkOrderStmt.step();
    const checkOrder = checkOrderStmt.getAsObject();
    checkOrderStmt.free();
    console.log('Order status after update:', checkOrder.status);
  } catch (e) {
    console.error('Order update failed:', e.message);
    db.run('ROLLBACK');
  }

  // Test 3: Try to update table status
  console.log('\n--- TEST TABLE UPDATE ---');
  try {
    db.run('BEGIN TRANSACTION');
    const tableUpdateStmt = db.prepare(`
      UPDATE tables
      SET status = 'available'
      WHERE id = 2
    `);
    const result = tableUpdateStmt.run();
    tableUpdateStmt.free();
    console.log('Table update result:', result);
    db.run('COMMIT');
    
    // Check if it worked
    const checkTableStmt = db.prepare('SELECT status FROM tables WHERE id = 2');
    checkTableStmt.step();
    const checkTable = checkTableStmt.getAsObject();
    checkTableStmt.free();
    console.log('Table status after update:', checkTable.status);
  } catch (e) {
    console.error('Table update failed:', e.message);
    db.run('ROLLBACK');
  }

  db.close();
}).catch(err => {
  console.error('Error loading sql.js:', err);
});
