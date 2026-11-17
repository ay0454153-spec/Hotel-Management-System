// Final integrity check + copy to client-facing filename
const fs = require('fs');
const init = require('sql.js');
const SRC = 'C:/Users/sachR/Downloads/hotelbardost-backup-1794905287062-stocked.db';
const DST = 'C:/Users/sachR/Downloads/HotelDeepali_Restore_Stocked_17Nov2026.db';
init().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(SRC));
  const g = (s) => { try { const r = db.exec(s); return r.length ? r[0].values : []; } catch (e) { return [['ERR ' + e.message]]; } };
  console.log('integrity_check:', g('PRAGMA integrity_check')[0][0]);
  console.log('fk violations:', g('PRAGMA foreign_key_check').length);
  console.log('schema:', g('SELECT MAX(version) FROM schema_version')[0][0]);
  console.log('restaurant:', g("SELECT value FROM settings WHERE key='restaurant_name'")[0][0]);
  console.log('inventory:', g('SELECT COUNT(*) FROM inventory_items')[0][0], '| menu:', g('SELECT COUNT(*) FROM menu_items')[0][0], '| movements:', g('SELECT COUNT(*) FROM stock_movements')[0][0]);
  const t = g('SELECT ROUND(SUM(store_stock),2), ROUND(SUM(counter_stock),2) FROM inventory_items WHERE is_liquor=1')[0];
  console.log('liquor totals: store', t[0], '| counter', t[1]);
  db.close();
  fs.copyFileSync(SRC, DST);
  const st = fs.statSync(DST);
  console.log('COPIED ->', DST, '(' + st.size + ' bytes)');
});
