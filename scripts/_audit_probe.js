console.log('START');
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const DB_PATH = 'C:/Users/sachR/Downloads/hotelbardost-backup_16-11.db';
console.log('requires ok');
(async () => {
  console.log('in async');
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '../node_modules/sql.js/dist', f) });
  console.log('sqljs loaded');
  const db = new SQL.Database(fs.readFileSync(DB_PATH));
  console.log('db open');
  const r = db.exec('SELECT COUNT(*) FROM bar_orders');
  console.log(JSON.stringify(r[0].values));
  db.close();
  console.log('DONE');
})().catch(e => console.log('CATCH:', e.message));
