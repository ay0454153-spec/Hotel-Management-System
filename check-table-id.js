const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const dbPath = path.join('C:\\Users\\sachR\\AppData\\Roaming\\samindra', 'samindra.db');

initSqlJs().then(SQL => {
  const fileBuffer = fs.readFileSync(dbPath);
  const db = new SQL.Database(fileBuffer);

  console.log('\n=== CHECKING ORDERS WITH NULL table_id ===');
  
  const orders = db.exec(`
    SELECT o.id, o.table_id, o.status, b.id as bill_id, b.bill_number
    FROM orders o
    LEFT JOIN bills b ON o.id = b.order_id
    WHERE o.status = 'paid'
    ORDER BY o.id DESC
    LIMIT 10
  `);

  if (orders.length > 0 && orders[0].values) {
    console.log('\nRecent paid orders:');
    orders[0].values.forEach(row => {
      const tableId = row[1];
      console.log(`Order ID: ${row[0]}, Table ID: ${tableId === null ? 'NULL' : tableId}, Status: ${row[2]}, Bill ID: ${row[3]}, Bill Number: ${row[4]}`);
    });
  } else {
    console.log('No paid orders found.');
  }

  console.log('\n=== CHECKING TABLES STATUS ===');
  const tables = db.exec('SELECT id, table_number, status FROM tables ORDER BY table_number');
  
  if (tables.length > 0 && tables[0].values) {
    console.log('\nAll tables:');
    tables[0].values.forEach(row => {
      console.log(`Table ID: ${row[0]}, Number: ${row[1]}, Status: ${row[2]}`);
    });
  }

  console.log('\n=== CHECKING ORDERS WITH NULL table_id (ALL) ===');
  const nullTableOrders = db.exec(`
    SELECT o.id, o.status, o.created_at
    FROM orders o
    WHERE o.table_id IS NULL
  `);

  if (nullTableOrders.length > 0 && nullTableOrders[0].values) {
    console.log('\nOrders with NULL table_id:');
    nullTableOrders[0].values.forEach(row => {
      console.log(`Order ID: ${row[0]}, Status: ${row[1]}, Created: ${row[2]}`);
    });
  } else {
    console.log('No orders with NULL table_id found.');
  }

  db.close();
}).catch(err => {
  console.error('Error:', err);
});
