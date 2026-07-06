const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const dbPath = path.join('C:\\Users\\sachR\\AppData\\Roaming\\samindra', 'samindra.db');

initSqlJs().then(SQL => {
  const fileBuffer = fs.readFileSync(dbPath);
  const db = new SQL.Database(fileBuffer);

  console.log('\n=== SIMULATING EXACT BACKEND QUERY ===');
  
  // Exact query from reports.js line 11-16
  const today = new Date().toISOString().split('T')[0];
  console.log('Today variable:', today);

  const todaySalesStmt = db.prepare(
    "SELECT COALESCE(SUM(grand_total),0) as total, COUNT(*) as count FROM bills WHERE date(paid_at)=date(?)"
  );
  todaySalesStmt.bind([today]);
  const todaySales = todaySalesStmt.getAsObject();
  todaySalesStmt.free();
  
  console.log('todaySales result:', todaySales);

  // Check active tables query
  const activeTablesStmt = db.prepare(
    "SELECT COUNT(*) as count FROM tables WHERE status IN ('occupied','billing')"
  );
  const activeTables = activeTablesStmt.getAsObject();
  activeTablesStmt.free();
  
  console.log('activeTables result:', activeTables);

  // Check recent bills query
  const recentBillsStmt = db.prepare(`
    SELECT b.bill_number, b.grand_total, b.payment_method, b.paid_at, t.table_number
    FROM bills b
    LEFT JOIN orders o ON b.order_id=o.id
    LEFT JOIN tables t ON o.table_id=t.id
    ORDER BY b.paid_at DESC LIMIT 8
  `);
  const recentBills = [];
  while (recentBillsStmt.step()) {
    recentBills.push(recentBillsStmt.getAsObject());
  }
  recentBillsStmt.free();
  
  console.log('recentBills count:', recentBills.length);
  console.log('First recent bill:', recentBills[0]);

  // Check if there's a data type issue
  console.log('\n=== DATA TYPE CHECK ===');
  console.log('todaySales.total type:', typeof todaySales.total);
  console.log('todaySales.count type:', typeof todaySales.count);
  console.log('activeTables.count type:', typeof activeTables.count);

  db.close();
}).catch(err => {
  console.error('Error:', err);
});
