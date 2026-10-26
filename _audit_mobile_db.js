const fs = require('fs');
const initSqlJs = require('sql.js');
initSqlJs({ locateFile: f => 'node_modules/sql.js/dist/' + f }).then(SQL => {
  const db = new SQL.Database(fs.readFileSync(process.env.APPDATA + '/samindra/clients/prince/samindra.db'));
  const cols = t => { const st = db.prepare('PRAGMA table_info(' + t + ')'); const r = []; while (st.step()) r.push(st.getAsObject().name); st.free(); return r; };
  const q = s => { try { const st = db.prepare(s); const r = []; while (st.step()) r.push(st.getAsObject()); st.free(); return r; } catch (e) { return 'ERR ' + e.message; } };
  console.log('users cols:', cols('users').join(','));
  console.log('tables cols:', cols('tables').join(','));
  const tbls = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name");
  const names = []; while (tbls.step()) names.push(tbls.getAsObject().name); tbls.free();
  console.log('ALL TABLES:', names.join(', '));
  console.log('USERS:', JSON.stringify(q('SELECT * FROM users')));
  console.log('TABLES:', JSON.stringify(q('SELECT * FROM tables ORDER BY CAST(table_number AS INTEGER)')));
  console.log('MENU_ITEMS total:', q('SELECT COUNT(*) c FROM menu_items')[0].c);
  console.log('MENU sample:', JSON.stringify(q('SELECT * FROM menu_items LIMIT 3')));
  console.log('ORDERS:', JSON.stringify(q('SELECT id,table_id,status FROM orders ORDER BY id DESC LIMIT 10')));
});
