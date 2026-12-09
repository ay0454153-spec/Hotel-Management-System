const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join('node_modules/sql.js/dist', f) });
  for (const [tag, p] of [['deepali', process.env.APPDATA + '/samindra/clients/hotel-deepali/samindra.db'], ['vishwa', process.env.APPDATA + '/samindra/clients/hotel-vishwa/hotel-vishwa.db']]) {
    const db = new SQL.Database(fs.readFileSync(p));
    const r = db.exec(`SELECT key,value FROM settings WHERE key LIKE '%restaurant%' OR key LIKE '%name%' OR key LIKE '%hotel%' LIMIT 8`);
    console.log('== ' + tag + ' ==');
    for (const row of (r[0]?.values || [])) console.log(`  ${row[0]} = ${row[1]}`);
    const c = db.exec('SELECT COUNT(*) FROM menu_items');
    console.log('  menu_items: ' + c[0].values[0][0]);
    const b = db.exec('SELECT COUNT(*) FROM bills');
    console.log('  bills: ' + b[0].values[0][0]);
  }
})();
