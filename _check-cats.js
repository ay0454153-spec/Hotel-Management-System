const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const p = path.join(process.env.APPDATA, 'samindra', 'samindra.db');

initSqlJs({ locateFile: f => path.join('node_modules', 'sql.js', 'dist', f) }).then(SQL => {
  const db = new SQL.Database(fs.readFileSync(p));
  const q = (s) => { const r = db.exec(s); return r[0] ? r[0].values : []; };
  console.log('--- liquor categories ---');
  q("SELECT category, COUNT(*) FROM inventory_items WHERE is_liquor=1 GROUP BY category ORDER BY 2 DESC")
    .forEach(r => console.log(`  ${r[0] || '(null)'}: ${r[1]}`));
  console.log('--- sample names per category ---');
  q("SELECT category, name FROM inventory_items WHERE is_liquor=1 ORDER BY category, name")
    .forEach(r => console.log(`  [${r[0]}] ${r[1]}`));
  db.close();
});
