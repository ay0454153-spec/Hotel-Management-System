const fs = require('fs');
const initSqlJs = require('sql.js');
initSqlJs({ locateFile: f => 'node_modules/sql.js/dist/' + f }).then(SQL => {
  const db = new SQL.Database(fs.readFileSync(process.env.APPDATA + '/samindra/clients/hotel-deepali/samindra.db'));
  const q = s => { try { const st = db.prepare(s); const r = []; while (st.step()) r.push(st.getAsObject()); st.free(); return r; } catch (e) { return 'ERR ' + e.message; } };
  console.log('tables:', q('SELECT COUNT(*) c FROM tables')[0].c);
  console.log('menu_items:', q('SELECT COUNT(*) c FROM menu_items')[0].c);
  console.log('inventory:', q('SELECT COUNT(*) c FROM inventory_items')[0].c);
  console.log('categories:', q('SELECT COUNT(*) c FROM categories')[0].c);
  console.log('users:', JSON.stringify(q('SELECT id,name,role,pin FROM users')));
  console.log('restaurant:', JSON.stringify(q("SELECT value FROM settings WHERE key='restaurant_name'")));
  console.log('table list:', JSON.stringify(q('SELECT table_number,status,floor_name FROM tables ORDER BY CAST(table_number AS INTEGER) LIMIT 20')));
});
