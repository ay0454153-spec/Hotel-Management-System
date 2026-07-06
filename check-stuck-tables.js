const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const dbPath = path.join('C:\\Users\\sachR\\AppData\\Roaming\\samindra', 'samindra.db');

initSqlJs().then(SQL => {
  const fileBuffer = fs.readFileSync(dbPath);
  const db = new SQL.Database(fileBuffer);

  console.log('\n=== CHECKING BILLS FOR STUCK TABLES (T-02, T-04) ===');
  
  const bills = db.exec(`
    SELECT b.id, b.bill_number, b.paid_at, b.grand_total, b.payment_method,
           o.id as order_id, o.status as order_status, o.table_id,
           t.table_number
    FROM bills b
    LEFT JOIN orders o ON b.order_id = o.id
    LEFT JOIN tables t ON o.table_id = t.id
    WHERE t.table_number IN ('T-02', 'T-04')
    ORDER BY b.id DESC
  `);

  if (bills.length > 0 && bills[0].values) {
    console.log('\nBills for T-02 and T-04:');
    bills[0].values.forEach(row => {
      console.log(`Bill ID: ${row[0]}, Number: ${row[1]}, Paid At: ${row[2] || 'UNPAID'}, Total: ${row[5]}, Order ID: ${row[6]}, Order Status: ${row[7]}, Table ID: ${row[8]}, Table: ${row[9]}`);
    });
  } else {
    console.log('No bills found for T-02 and T-04.');
  }

  console.log('\n=== CHECKING ACTIVE ORDERS FOR T-02, T-04 ===');
  const activeOrders = db.exec(`
    SELECT o.id, o.status, o.table_id, t.table_number
    FROM orders o
    LEFT JOIN tables t ON o.table_id = t.id
    WHERE t.table_number IN ('T-02', 'T-04')
      AND o.status IN ('open', 'held', 'billed')
    ORDER BY o.id DESC
  `);

  if (activeOrders.length > 0 && activeOrders[0].values) {
    console.log('\nActive orders for T-02 and T-04:');
    activeOrders[0].values.forEach(row => {
      console.log(`Order ID: ${row[0]}, Status: ${row[1]}, Table ID: ${row[2]}, Table: ${row[3]}`);
    });
  } else {
    console.log('No active orders found for T-02 and T-04.');
  }

  console.log('\n=== CHECKING ALL ORDERS FOR T-02, T-04 ===');
  const allOrders = db.exec(`
    SELECT o.id, o.status, o.table_id, t.table_number, o.created_at
    FROM orders o
    LEFT JOIN tables t ON o.table_id = t.id
    WHERE t.table_number IN ('T-02', 'T-04')
    ORDER BY o.id DESC
  `);

  if (allOrders.length > 0 && allOrders[0].values) {
    console.log('\nAll orders for T-02 and T-04:');
    allOrders[0].values.forEach(row => {
      console.log(`Order ID: ${row[0]}, Status: ${row[1]}, Table ID: ${row[2]}, Table: ${row[3]}, Created: ${row[4]}`);
    });
  }

  db.close();
}).catch(err => {
  console.error('Error:', err);
});
