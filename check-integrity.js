const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const dbPath = path.join('C:\\Users\\sachR\\AppData\\Roaming\\samindra', 'samindra.db');

initSqlJs().then(SQL => {
  const fileBuffer = fs.readFileSync(dbPath);
  const db = new SQL.Database(fileBuffer);

  console.log('\n=== CHECKING DATABASE INTEGRITY ===');
  
  // Check if foreign keys are enforced
  const fkStatus = db.exec('PRAGMA foreign_keys');
  console.log('Foreign keys status:', fkStatus[0].values[0]);

  // Check database integrity
  try {
    const integrity = db.exec('PRAGMA integrity_check');
    console.log('Database integrity check:', integrity[0].values[0]);
  } catch (e) {
    console.log('Integrity check failed:', e.message);
  }

  // Check if there are any corrupted pages
  try {
    const quickCheck = db.exec('PRAGMA quick_check');
    console.log('Quick check:', quickCheck[0].values[0]);
  } catch (e) {
    console.log('Quick check failed:', e.message);
  }

  console.log('\n=== CHECKING ORDER 44, 43, 42 ROW EXISTENCE ===');
  const orderCheck = db.exec(`
    SELECT id, status, table_id FROM orders WHERE id IN (44, 43, 42)
  `);

  if (orderCheck.length > 0 && orderCheck[0].values) {
    console.log('Orders 44, 43, 42:');
    orderCheck[0].values.forEach(row => {
      console.log(`Order ID: ${row[0]}, Status: ${row[1]}, Table ID: ${row[2]}`);
    });
  }

  console.log('\n=== CHECKING IF UPDATES ACTUALLY RAN (CHANGES COUNT) ===');
  // Try to manually update order 44 to 'paid' and see if it works
  try {
    const testUpdate = db.prepare("UPDATE orders SET status='paid' WHERE id=44");
    const changes = testUpdate.run();
    testUpdate.free();
    console.log('Manual update of order 44 to "paid":', changes);
    
    // Check if it actually changed
    const checkAfter = db.exec("SELECT status FROM orders WHERE id=44");
    console.log('Order 44 status after manual update:', checkAfter[0].values[0]);
    
    // Revert it back
    const revert = db.prepare("UPDATE orders SET status='billed' WHERE id=44");
    revert.run();
    revert.free();
    console.log('Reverted order 44 back to "billed"');
  } catch (e) {
    console.log('Manual update failed:', e.message);
  }

  console.log('\n=== CHECKING TABLE 2 UPDATE ===');
  try {
    const testTableUpdate = db.prepare("UPDATE tables SET status='available' WHERE id=2");
    const changes = testTableUpdate.run();
    testTableUpdate.free();
    console.log('Manual update of table 2 to "available":', changes);
    
    const checkTableAfter = db.exec("SELECT status FROM tables WHERE id=2");
    console.log('Table 2 status after manual update:', checkTableAfter[0].values[0]);
    
    // Revert
    const revertTable = db.prepare("UPDATE tables SET status='billing' WHERE id=2");
    revertTable.run();
    revertTable.free();
    console.log('Reverted table 2 back to "billing"');
  } catch (e) {
    console.log('Manual table update failed:', e.message);
  }

  db.close();
}).catch(err => {
  console.error('Error:', err);
});
