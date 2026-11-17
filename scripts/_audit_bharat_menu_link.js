const I = require('sql.js'), fs = require('fs'), p = require('path');
I({ locateFile: f => p.join('node_modules/sql.js/dist', f) }).then(S => {
  const d = new S.Database(fs.readFileSync('C:/Users/sachR/Downloads/hotelbardost-backup-1793925772998.db'));
  const a = q => d.exec(q).map(r => r.values.map(v => Object.fromEntries(r.columns.map((c, i) => [c, v[i]])))).flat();
  const dump = (l, q) => { console.log('=== ' + l); try { a(q).forEach(r => console.log(JSON.stringify(r))); } catch (e) { console.log('ERR', e.message); } };
  dump('menu_items cols', 'PRAGMA table_info(menu_items)');
  dump('menu inv link', 'SELECT COUNT(*) n, COUNT(inventory_item_id) linked FROM menu_items');
  dump('menu null price rows', 'SELECT id,name,price,category_id FROM menu_items WHERE price IS NULL OR price<=0');
  dump('kot tickets', 'SELECT * FROM kot_tickets');
  dump('kot pending', "SELECT COUNT(*) n FROM kot_items WHERE status='pending'");
});
