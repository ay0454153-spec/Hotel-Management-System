// Delete the junk "." menu item (id 1116) — inventory row already gone.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
(async () => {
  const SQL = await initSqlJs();
  const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
  const db = new SQL.Database(fs.readFileSync(DB));
  const all = (s, p = []) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };

  console.log('before:', JSON.stringify(all('SELECT id,name,price,inventory_item_id,is_available FROM menu_items WHERE id=1116')));
  console.log('refs: order_items', all('SELECT COUNT(*) FROM order_items WHERE menu_item_id=1116')[0][0],
    '| bill_items', all('SELECT COUNT(*) FROM bill_items WHERE menu_item_id=1116')[0][0],
    '| prices', all('SELECT COUNT(*) FROM menu_item_prices WHERE menu_item_id=1116')[0][0],
    '| recipes', all('SELECT COUNT(*) FROM recipes WHERE menu_item_id=1116')[0][0]);
  db.run('DELETE FROM menu_item_prices WHERE menu_item_id=1116');
  db.run('DELETE FROM menu_items WHERE id=1116');
  fs.writeFileSync(DB, Buffer.from(db.export()));
  console.log('after:', JSON.stringify(all('SELECT COUNT(*) FROM menu_items WHERE id=1116')));
  console.log('kitchen inventory:', all('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=0')[0][0],
    '| food linked:', all(`SELECT COUNT(*) FROM menu_items m JOIN categories c ON c.id=m.category_id WHERE c.item_type='kitchen' AND m.inventory_item_id IS NOT NULL`)[0][0]);
  db.close();
})();
