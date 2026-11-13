const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const dbp = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');

initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(dbp));
  const q = (s) => { const r = db.exec(s); return r.length ? r[0].values : []; };

  const tables = q("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map(r => r[0]);
  console.log('ALL TABLES + counts:');
  for (const t of tables) {
    try { console.log(`  ${t}: ${q(`SELECT COUNT(*) FROM "${t}"`)[0][0]}`); }
    catch (e) { console.log(`  ${t}: <err>`); }
  }
  db.close();
});
