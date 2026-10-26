const fs = require('fs');
const initSqlJs = require('sql.js');
initSqlJs({ locateFile: f => 'node_modules/sql.js/dist/' + f }).then(SQL => {
  const db = new SQL.Database(fs.readFileSync(process.env.APPDATA + '/samindra/clients/hotel-deepali/samindra.db'));
  const q = s => { try { const st = db.prepare(s); const r = []; while (st.step()) r.push(st.getAsObject()); st.free(); return r; } catch (e) { return 'ERR ' + e.message; } };
  console.log('avail dist:', JSON.stringify(q('SELECT is_available, COUNT(*) c FROM menu_items GROUP BY is_available')));
  console.log('null cat:', JSON.stringify(q('SELECT COUNT(*) c FROM menu_items WHERE category_id IS NULL')));
  console.log('cats:', JSON.stringify(q('SELECT id,name,item_type FROM categories LIMIT 12')));
  console.log('item->cat join check:', JSON.stringify(q('SELECT mi.category_id, COUNT(*) c FROM menu_items mi LEFT JOIN categories c ON mi.category_id=c.id WHERE c.id IS NULL GROUP BY mi.category_id')));
  console.log('sample:', JSON.stringify(q('SELECT id,name,price,is_available,category_id,is_liquor,inventory_item_id FROM menu_items LIMIT 5')));
});
