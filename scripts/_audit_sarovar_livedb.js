// READ-ONLY — compare live sarovar client DB on this machine for register data.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const DB_PATH = 'C:/Users/sachR/AppData/Roaming/samindra/clients/sarovar/samindra.db';

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '../node_modules/sql.js/dist', f) });
  const db = new SQL.Database(fs.readFileSync(DB_PATH));
  const all = (q, p = []) => db.exec(q, p).map(r => r.values.map(row => Object.fromEntries(r.columns.map((c, i) => [c, row[i]])))).flat();
  const one = q => (all(q)[0] || {});
  const dump = (l, q) => { console.log('\n=== ' + l + ' ==='); try { all(q).forEach(r => console.log(JSON.stringify(r))); } catch (e) { console.log('ERR:', e.message); } };

  dump('ver', 'SELECT MAX(version) v FROM schema_version');
  dump('identity', "SELECT key,value FROM settings WHERE key IN ('restaurant_name','business_mode','upi_id')");
  const tabs = ['inventory_items','daily_register_items','daily_register_reports','daily_stock_verifications','stock_movements','purchases','suppliers','menu_items','excise_archive_items','bills','orders','payments'];
  for (const t of tabs) { try { console.log(t, JSON.stringify(one('SELECT COUNT(*) n FROM ' + t))); } catch (e) { console.log(t, 'MISSING'); } }
  dump('liquor menu', 'SELECT COUNT(*) n FROM menu_items WHERE is_liquor=1');
  dump('register reports', 'SELECT * FROM daily_register_reports ORDER BY business_date DESC LIMIT 8');
  dump('verifications', 'SELECT * FROM daily_stock_verifications LIMIT 5');
  dump('register items', 'SELECT COUNT(*) n, SUM(active) act FROM daily_register_items');
  dump('orders timeline', 'SELECT MIN(created_at) f, MAX(created_at) l FROM orders');
  dump('bills timeline', 'SELECT MIN(billed_at) f, MAX(billed_at) l, COUNT(*) n FROM bills');
  db.close();
})();
