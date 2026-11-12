const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  for (const p of process.argv.slice(2)) {
    if (!fs.existsSync(p)) { console.log(p + ' MISSING'); continue; }
    const db = new SQL.Database(fs.readFileSync(p));
    const one = q => { const x = db.exec(q); return x[0] && x[0].values[0] ? x[0].values[0][0] : 'n/a'; };
    console.log(path.basename(p));
    console.log('  name=' + one("SELECT value FROM settings WHERE key='restaurant_name'") +
      ' | dist=' + one("SELECT value FROM settings WHERE key='excise_district'") +
      ' | menu=' + one('SELECT COUNT(*) FROM menu_items') +
      ' | bills=' + one('SELECT COUNT(*) FROM bills') +
      ' | schema=' + one('SELECT MAX(version) FROM schema_version') +
      ' | last_bill=' + one('SELECT MAX(paid_at) FROM bills'));
    db.close();
  }
})().catch(e => { console.error(e.stack || e.message); process.exit(1); });
