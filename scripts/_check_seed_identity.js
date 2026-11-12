const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  const targets = [
    'resources/seed/samindra.db',
    'dist-electron/win-unpacked/resources/seed/samindra.db',
  ];
  for (const p of targets) {
    const full = path.join(__dirname, '..', p);
    if (!fs.existsSync(full)) { console.log('== ' + p + ' MISSING'); continue; }
    const db = new SQL.Database(fs.readFileSync(full));
    const r = db.exec("SELECT key,value FROM settings WHERE key IN ('restaurant_name','restaurant_address','excise_district','upi_id','setup_complete')");
    console.log('== ' + p);
    console.log(r[0] ? r[0].values.map(v => v[0] + '=' + v[1]).join(' | ') : '(no settings)');
    const one = q => { const x = db.exec(q); return x[0] ? x[0].values[0][0] : 'n/a'; };
    console.log('menu=' + one('SELECT COUNT(*) FROM menu_items') +
      ' inv=' + one('SELECT COUNT(*) FROM inventory_items') +
      ' schema=' + one('SELECT MAX(version) FROM schema_version') +
      ' tables=' + one('SELECT COUNT(*) FROM tables') +
      ' users=' + one('SELECT COUNT(*) FROM users'));
    db.close();
  }
})().catch(e => { console.error(e.stack || e.message); process.exit(1); });
