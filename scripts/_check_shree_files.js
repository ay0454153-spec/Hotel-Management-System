const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  const files = [
    'C:\\Users\\sachR\\Downloads\\hotelbardost-backup-1794396332579 (1).db',
    'C:\\Users\\sachR\\Downloads\\hotelbardost-backup-1794396332579-FIXED.db',
    'C:\\Users\\sachR\\Downloads\\SHREE-BAR-RESTORE-THIS-FILE.db',
  ];
  for (const p of files) {
    if (!fs.existsSync(p)) { console.log(p + ' MISSING'); continue; }
    const buf = fs.readFileSync(p);
    console.log('==== ' + path.basename(p));
    console.log('  size=' + buf.length + ' md5=' + crypto.createHash('md5').update(buf).digest('hex'));
    const db = new SQL.Database(buf);
    const one = q => { const x = db.exec(q); return x[0] && x[0].values[0] ? x[0].values[0][0] : 'n/a'; };
    const all = q => { const x = db.exec(q); return x[0] ? x[0].values : []; };
    // schema_version rows
    console.log('  schema_rows=' + all('SELECT version FROM schema_version ORDER BY version').map(r => r[0]).join(','));
    // bill_sequences
    try {
      const bs = all('SELECT * FROM bill_sequences');
      console.log('  bill_sequences=' + JSON.stringify(bs));
    } catch (e) { console.log('  bill_sequences ERR ' + e.message); }
    // key settings
    const keys = ['restaurant_name', 'restaurant_address', 'excise_district', 'excise_licence_number', 'upi_id', 'setup_complete', 'activation_key', 'hide_non_tp'];
    for (const k of keys) {
      const v = one(`SELECT value FROM settings WHERE key='${k}'`);
      console.log(`  setting ${k}=${v}`);
    }
    // users
    console.log('  users=' + all("SELECT id,name,role FROM users").map(r => r.join(':')).join(' | '));
    // counts
    console.log('  counts menu=' + one('SELECT COUNT(*) FROM menu_items') + ' inv=' + one('SELECT COUNT(*) FROM inventory_items') +
      ' orders=' + one('SELECT COUNT(*) FROM orders') + ' bills=' + one('SELECT COUNT(*) FROM bills') +
      ' tables=' + one('SELECT COUNT(*) FROM tables') + ' stock_mov=' + one('SELECT COUNT(*) FROM stock_movements'));
    db.close();
  }
})().catch(e => { console.error(e.stack || e.message); process.exit(1); });
