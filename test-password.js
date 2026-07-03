const initSqlJs = require('sql.js');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');

const dbPath = path.join(process.env.APPDATA || path.join(process.env.HOME, '.config'), 'samindra', 'samindra.db');

initSqlJs().then(SQL => {
  const fileBuffer = fs.readFileSync(dbPath);
  const db = new SQL.Database(fileBuffer);

  const users = db.exec('SELECT * FROM users');
  if (users.length > 0) {
    const user = {
      id: users[0].values[0][0],
      name: users[0].values[0][1],
      email: users[0].values[0][2],
      password_hash: users[0].values[0][3],
      role: users[0].values[0][4],
      is_active: users[0].values[0][5]
    };
    
    console.log('User:', user.name);
    console.log('Email:', user.email);
    console.log('Hash:', user.password_hash);
    
    const testPassword = 'admin123';
    const isValid = bcrypt.compareSync(testPassword, user.password_hash);
    console.log(`Password "${testPassword}" valid: ${isValid}`);
    
    if (!isValid) {
      console.log('\nRe-creating password hash...');
      const newHash = bcrypt.hashSync(testPassword, 10);
      console.log('New hash:', newHash);
      
      // Update in database
      db.run('UPDATE users SET password_hash = ? WHERE id = ?', [newHash, user.id]);
      
      // Save
      const data = db.export();
      const buffer = Buffer.from(data);
      fs.writeFileSync(dbPath, buffer);
      console.log('Password updated in database!');
    }
  }

  db.close();
}).catch(err => {
  console.error('Error:', err);
});
