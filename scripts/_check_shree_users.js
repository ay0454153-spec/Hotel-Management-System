const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  const dbPath = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'sarovar', 'samindra.db');
  const db = new SQL.Database(fs.readFileSync(dbPath));
  const cols = db.exec("PRAGMA table_info(users)")[0].values.map(r => r[1]);
  console.log('cols: ' + cols.join(','));
  const rows = db.exec('SELECT * FROM users');
  if (rows[0]) {
    const names = rows[0].columns;
    for (const v of rows[0].values) {
      const o = {};
      names.forEach((n, i) => o[n] = v[i]);
      console.log(JSON.stringify(o));
    }
  }
  db.close();
})().catch(e => { console.error(e.stack || e.message); process.exit(1); });
