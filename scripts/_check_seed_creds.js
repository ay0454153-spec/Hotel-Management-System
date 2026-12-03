// Read the shipped seed's owner creds: PIN (plaintext) + bcrypt-check the
// password against the Admin@123 convention.
const initSqlJs = require('sql.js');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');

const DB = path.join(__dirname, '..', 'resources', 'seed', 'samindra.db');

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DB));
  const row = db.exec(
    "SELECT name, email, pin, password_hash FROM users WHERE role='owner'"
  )[0].values[0];
  console.log('name:', row[0]);
  console.log('email:', row[1]);
  console.log('pin:', row[2]);
  console.log('password is Admin@123:', bcrypt.compareSync('Admin@123', row[3]));
})();
