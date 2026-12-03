// Check the shipped seed DB's owner row + client identity.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const DB = path.join(__dirname, '..', 'resources', 'seed', 'samindra.db');

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DB));
  const users = db.exec('SELECT id,name,email,role FROM users')[0];
  console.log('users:', JSON.stringify(users ? users.values : []));
  const s = db.exec("SELECT key,value FROM settings WHERE key='restaurant_name'")[0];
  console.log('restaurant_name:', JSON.stringify(s ? s.values : []));
})();
