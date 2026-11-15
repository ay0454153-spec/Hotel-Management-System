// Audit client's NEW live backup (v105 build) — printer settings, orders/KOT state, Rooms items.
const fs = require('fs');
const initSqlJs = require('sql.js');
const F = 'C:\\Users\\sachR\\Downloads\\hotelbardost-backup-1794577716763 (1).db';
initSqlJs().then(SQL => {
  const d = new SQL.Database(fs.readFileSync(F));
  const all = (s, p = []) => { try { const st = d.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o; } catch (e) { return ['ERR:' + e.message]; } };
  console.log('print settings:', JSON.stringify(all("SELECT key,value FROM settings WHERE key LIKE '%print%' OR key LIKE '%thermal%' OR key LIKE '%printer%'")));
  console.log('orders by status:', JSON.stringify(all('SELECT status, COUNT(*) n FROM orders GROUP BY status')));
  console.log('kot_tickets:', JSON.stringify(all('SELECT COUNT(*) n FROM kot_tickets')), '| bar_orders:', JSON.stringify(all('SELECT COUNT(*) n FROM bar_orders')));
  console.log('open bar_orders:', JSON.stringify(all('SELECT id,status,table_id FROM bar_orders WHERE status<>\'served\' LIMIT 10')));
  console.log('Rooms items:', JSON.stringify(all("SELECT id,name,price,is_liquor,item_type FROM menu_items WHERE category='Rooms'")));
  console.log('bills cols:', JSON.stringify(all('PRAGMA table_info(bills)').map(c => c.name)));
  console.log('recent bills:', JSON.stringify(all('SELECT id,number,grand_total,created_at FROM bills ORDER BY id DESC LIMIT 5')));
  console.log('users:', JSON.stringify(all('SELECT id,name,role,is_active FROM users')));
  console.log('lodging-ish tables:', JSON.stringify(all("SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE '%room%' OR name LIKE '%lodg%' OR name LIKE '%guest%')")));
  d.close();
}).catch(e => console.log('ERR', e.message));
