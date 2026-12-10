// Read-only: verify krishiraj DB has the kitchen-settlement schema + inspect
// categories/staff so settlement has something to settle.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const B = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-krishiraj', 'hotel-krishiraj.db');
(async () => {
  const SQL = await initSqlJs({ locateFile: f => require.resolve(`sql.js/dist/${f}`) });
  const db = new SQL.Database(fs.readFileSync(B));
  const q = s => { try { const st = db.prepare(s); const r = []; while (st.step()) r.push(st.getAsObject()); st.free(); return r; } catch (e) { return `ERR ${e.message}`; } };
  console.log('handler_payments:', JSON.stringify(q('PRAGMA table_info(handler_payments)').map ? q('PRAGMA table_info(handler_payments)').map(c => c.name) : q('PRAGMA table_info(handler_payments)')));
  console.log('menu handler cols:', JSON.stringify(q('PRAGMA table_info(menu_items)').map(c => c.name).filter(n => /handler|rate/i.test(n))));
  console.log('bill_items cols:', JSON.stringify(q('PRAGMA table_info(bill_items)').map(c => c.name)));
  console.log('staff:', JSON.stringify(q('SELECT id,name,role,is_active FROM staff LIMIT 10')));
  console.log('cats:', JSON.stringify(q('SELECT id,name,item_type,print_kot,print_bar FROM categories')));
  console.log('menu by cat:', JSON.stringify(q('SELECT c.name, c.item_type, COUNT(m.id) n FROM categories c LEFT JOIN menu_items m ON m.category_id=c.id GROUP BY c.id')));
  console.log('bills:', JSON.stringify(q('SELECT COUNT(*) n FROM bills')));
  db.close();
})().catch(e => { console.error(e); process.exit(1); });
