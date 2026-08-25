const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const dbPath = path.join(process.env.APPDATA || path.join(process.env.HOME, '.config'), 'samindra', 'samindra.db');

initSqlJs().then(SQL => {
  const fileBuffer = fs.readFileSync(dbPath);
  const db = new SQL.Database(fileBuffer);

  const stmt = db.prepare('SELECT id, name, email, pin FROM users WHERE email=?');
  stmt.bind(['hotelbardost@gmail.com']);
  if (stmt.step()) {
    const user = stmt.getAsObject();
    console.log('User:', user);
    console.log('PIN set:', user.pin ? 'YES (' + user.pin + ')' : 'NO');
  }
  stmt.free();
  db.close();
}).catch(err => {
  console.error('Error:', err);
});
