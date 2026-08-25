const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const dbPath = path.join(process.env.APPDATA || path.join(process.env.HOME, '.config'), 'samindra', 'samindra.db');

initSqlJs().then(SQL => {
  const fileBuffer = fs.readFileSync(dbPath);
  const db = new SQL.Database(fileBuffer);

  console.log('Setting PIN to 1122 for user hotelbardost@gmail.com...');
  
  const stmt = db.prepare('UPDATE users SET pin=? WHERE email=?');
  stmt.run(['1122', 'hotelbardost@gmail.com']);
  stmt.free();

  const data = db.export();
  const buffer = Buffer.from(data);
  fs.writeFileSync(dbPath, buffer);
  db.close();

  console.log('PIN set successfully to 1122');
}).catch(err => {
  console.error('Error:', err);
});
