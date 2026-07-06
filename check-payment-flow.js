const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');

const dbPath = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'samindra.db');
const dbBuffer = fs.readFileSync(dbPath);

initSqlJs().then(SQL => {
  const db = new SQL.Database(dbBuffer);

  console.log('=== CHECKING PAYMENT FLOW ===\n');

  // Check recent bills
  console.log('--- RECENT BILLS ---');
  const recentBillsStmt = db.prepare(`
    SELECT id, order_id, grand_total, paid_at 
    FROM bills 
    ORDER BY id DESC 
    LIMIT 5
  `);
  const recentBills = [];
  while (recentBillsStmt.step()) {
    recentBills.push(recentBillsStmt.getAsObject());
  }
  recentBillsStmt.free();
  console.log('Recent bills:', JSON.stringify(recentBills, null, 2));

  // Check recent orders
  console.log('\n--- RECENT ORDERS ---');
  const recentOrdersStmt = db.prepare(`
    SELECT id, table_id, status, created_at, updated_at 
    FROM orders 
    ORDER BY id DESC 
    LIMIT 5
  `);
  const recentOrders = [];
  while (recentOrdersStmt.step()) {
    recentOrders.push(recentOrdersStmt.getAsObject());
  }
  recentOrdersStmt.free();
  console.log('Recent orders:', JSON.stringify(recentOrders, null, 2));

  // Check table statuses
  console.log('\n--- TABLE STATUSES ---');
  const tablesStmt = db.prepare(`
    SELECT id, table_number, status 
    FROM tables 
    ORDER BY id
  `);
  const tables = [];
  while (tablesStmt.step()) {
    tables.push(tablesStmt.getAsObject());
  }
  tablesStmt.free();
  console.log('Tables:', JSON.stringify(tables, null, 2));

  // Check if the most recent bill has a paid_at timestamp
  if (recentBills.length > 0) {
    const latestBill = recentBills[0];
    console.log('\n--- LATEST BILL ANALYSIS ---');
    console.log(`Bill ID: ${latestBill.id}`);
    console.log(`Order ID: ${latestBill.order_id}`);
    console.log(`Paid At: ${latestBill.paid_at}`);
    console.log(`Has paid_at: ${!!latestBill.paid_at}`);
    
    // Check the corresponding order
    const orderStmt = db.prepare('SELECT * FROM orders WHERE id = ?');
    orderStmt.bind([latestBill.order_id]);
    orderStmt.step();
    const order = orderStmt.getAsObject();
    orderStmt.free();
    
    if (order) {
      console.log(`Order Status: ${order.status}`);
      console.log(`Order Table ID: ${order.table_id}`);
      
      // Check the table
      if (order.table_id) {
        const tableStmt = db.prepare('SELECT * FROM tables WHERE id = ?');
        tableStmt.bind([order.table_id]);
        tableStmt.step();
        const table = tableStmt.getAsObject();
        tableStmt.free();
        
        if (table) {
          console.log(`Table Status: ${table.status}`);
          console.log(`Table Number: ${table.table_number}`);
        }
      }
    }
  }
  
  db.close();
}).catch(err => {
  console.error('Error loading sql.js:', err);
});
