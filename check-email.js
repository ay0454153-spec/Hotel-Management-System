const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const dbPath = path.join(process.env.APPDATA || path.join(process.env.HOME, '.config'), 'samindra', 'samindra.db');
console.log('Database path:', dbPath);

initSqlJs().then(SQL => {
  const fileBuffer = fs.readFileSync(dbPath);
  const db = new SQL.Database(fileBuffer);

  console.log('\n=== ALL USERS WITH RAW EMAIL ===');
  const users = db.exec('SELECT id, name, email, role, is_active FROM users');
  if (users.length > 0) {
    users[0].values.forEach(row => {
      console.log(`ID: ${row[0]}`);
      console.log(`  Name: "${row[1]}"`);
      console.log(`  Email: "${row[2]}" (length: ${row[2].length})`);
      console.log(`  Role: ${row[3]}`);
      console.log(`  Active: ${row[4]}`);
    });
  } else {
    console.log('No users found!');
  }

  db.close();
}).catch(err => {
  console.error('Error:', err);
});
