const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const dbPath = path.join('C:\\Users\\sachR\\AppData\\Roaming\\samindra', 'samindra.db');

initSqlJs().then(SQL => {
  const fileBuffer = fs.readFileSync(dbPath);
  const db = new SQL.Database(fileBuffer);

  console.log('\n=== CHECKING RECENT PAID BILLS AND THEIR ORDERS ===');
  
  const recentBills = db.exec(`
    SELECT b.id, b.bill_number, b.paid_at, b.order_id,
           o.id as order_id_check, o.status as order_status, o.table_id,
           t.table_number, t.status as table_status
    FROM bills b
    LEFT JOIN orders o ON b.order_id = o.id
    LEFT JOIN tables t ON o.table_id = t.id
    WHERE b.paid_at IS NOT NULL
    ORDER BY b.id DESC
    LIMIT 5
  `);

  if (recentBills.length > 0 && recentBills[0].values) {
    console.log('\nRecent paid bills with order and table status:');
    recentBills[0].values.forEach(row => {
      console.log(`\nBill ID: ${row[0]}, Number: ${row[1]}, Paid At: ${row[2]}`);
      console.log(`  Bill.order_id: ${row[3]}`);
      console.log(`  Order ID: ${row[4]}, Order Status: ${row[5]}, Table ID: ${row[6]}`);
      console.log(`  Table: ${row[7]}, Table Status: ${row[8]}`);
    });
  }

  console.log('\n=== CHECKING ORDER 43, 42, 41 SPECIFICALLY ===');
  const specificOrders = db.exec(`
    SELECT o.id, o.status, o.table_id, o.updated_at,
           b.id as bill_id, b.paid_at,
           t.table_number, t.status as table_status
    FROM orders o
    LEFT JOIN bills b ON o.id = b.order_id
    LEFT JOIN tables t ON o.table_id = t.id
    WHERE o.id IN (43, 42, 41)
  `);

  if (specificOrders.length > 0 && specificOrders[0].values) {
    console.log('\nOrders 43, 42, 41:');
    specificOrders[0].values.forEach(row => {
      console.log(`\nOrder ID: ${row[0]}, Status: ${row[1]}, Table ID: ${row[2]}, Updated: ${row[3]}`);
      console.log(`  Bill ID: ${row[4]}, Bill Paid At: ${row[5]}`);
      console.log(`  Table: ${row[6]}, Table Status: ${row[7]}`);
    });
  }

  console.log('\n=== CHECKING IF BILLS 43, 42, 41 EXIST ===');
  const specificBills = db.exec(`
    SELECT id, bill_number, order_id, paid_at, grand_total
    FROM bills
    WHERE id IN (43, 42, 41)
  `);

  if (specificBills.length > 0 && specificBills[0].values) {
    console.log('\nBills 43, 42, 41:');
    specificBills[0].values.forEach(row => {
      console.log(`Bill ID: ${row[0]}, Number: ${row[1]}, Order ID: ${row[2]}, Paid At: ${row[3]}, Total: ${row[4]}`);
    });
  }

  db.close();
}).catch(err => {
  console.error('Error:', err);
});
