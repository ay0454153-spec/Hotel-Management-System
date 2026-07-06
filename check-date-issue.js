const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const dbPath = path.join('C:\\Users\\sachR\\AppData\\Roaming\\samindra', 'samindra.db');

initSqlJs().then(SQL => {
  const fileBuffer = fs.readFileSync(dbPath);
  const db = new SQL.Database(fileBuffer);

  console.log('\n=== CHECKING DATE FORMAT ISSUE ===');
  
  // Check what date() function returns for today
  const todaySql = db.exec("SELECT date('now', 'localtime') as today_local, date('now') as today_utc");
  console.log('SQLite date functions:', todaySql[0].values[0]);

  // Check paid_at format in recent bills
  const recentBills = db.exec(`
    SELECT id, bill_number, paid_at, date(paid_at) as paid_date
    FROM bills
    WHERE paid_at IS NOT NULL
    ORDER BY id DESC
    LIMIT 5
  `);

  if (recentBills.length > 0 && recentBills[0].values) {
    console.log('\nRecent bills with paid_at and date(paid_at):');
    recentBills[0].values.forEach(row => {
      console.log(`Bill ID: ${row[0]}, Number: ${row[1]}, paid_at: ${row[2]}, date(paid_at): ${row[3]}`);
    });
  }

  // Test the actual query used in dashboard
  const todayJs = new Date().toISOString().split('T')[0];
  console.log('\nJavaScript today variable:', todayJs);

  const testQuery = db.exec(`
    SELECT COALESCE(SUM(grand_total),0) as total, COUNT(*) as count 
    FROM bills 
    WHERE date(paid_at)=date(?)
  `);
  
  const testStmt = db.prepare("SELECT COALESCE(SUM(grand_total),0) as total, COUNT(*) as count FROM bills WHERE date(paid_at)=date(?)");
  testStmt.bind([todayJs]);
  testStmt.step();
  const result = testStmt.getAsObject();
  testStmt.free();
  
  console.log('Query result with JS today:', result);

  // Test with SQLite local date
  const testQuery2 = db.exec(`
    SELECT COALESCE(SUM(grand_total),0) as total, COUNT(*) as count 
    FROM bills 
    WHERE date(paid_at)=date('now', 'localtime')
  `);
  console.log('Query result with SQLite local date:', testQuery2[0].values[0]);

  db.close();
}).catch(err => {
  console.error('Error:', err);
});
