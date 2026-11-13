const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const seed = path.resolve('resources/seed/samindra.db');
const live = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
initSqlJs().then((SQL) => {
  for (const [label, p] of [['SEED', seed], ['LIVE', live]]) {
    const db = new SQL.Database(fs.readFileSync(p));
    const q = (s) => { const r = db.exec(s); return r.length ? r[0].values[0][0] : null; };
    console.log(label, fs.statSync(p).size, fs.statSync(p).mtime,
      '| ntp movs:', q("SELECT COUNT(*) FROM stock_movements WHERE reason='manual_ntp_in'"),
      '| purchases:', q('SELECT COUNT(*) FROM purchases'),
      '| store:', q('SELECT SUM(store_stock) FROM inventory_items'),
      '| counter:', q('SELECT SUM(counter_stock) FROM inventory_items'));
    db.close();
  }
});
