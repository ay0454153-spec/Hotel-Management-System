const initSqlJs = require('sql.js');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');

const dbPath = path.join(process.env.APPDATA || path.join(process.env.HOME, '.config'), 'samindra', 'samindra.db');
console.log('Database path:', dbPath);

initSqlJs().then(SQL => {
  const fileBuffer = fs.readFileSync(dbPath);
  const db = new SQL.Database(fileBuffer);

  console.log('\n=== USERS IN DATABASE ===');
  const users = db.exec('SELECT id, name, email, role, is_active FROM users');
  if (users.length > 0) {
    users[0].values.forEach(row => {
      console.log(`ID: ${row[0]}, Name: ${row[1]}, Email: ${row[2]}, Role: ${row[3]}, Active: ${row[4]}`);
    });
  } else {
    console.log('No users found!');
  }

  // Test password verification
  console.log('\n=== TESTING PASSWORD ===');
  const userStmt = db.prepare('SELECT * FROM users WHERE email=?');
  userStmt.bind(['cravi4655@gmail.com']);
  const user = userStmt.getAsObject();
  userStmt.free();

  if (user && user.id) {
    console.log('User found:', user.name);
    console.log('Password hash:', user.password_hash);
    
    const testPassword = 'admin123';
    const isValid = bcrypt.compareSync(testPassword, user.password_hash);
    console.log(`Password "${testPassword}" valid: ${isValid}`);
  } else {
    console.log('User not found!');
  }

  db.close();
}).catch(err => {
  console.error('Error:', err);
});
