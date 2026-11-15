// Audit H1 order state in client's new backup — find the cancelled order the bill flow hits.
const fs = require('fs');
const initSqlJs = require('sql.js');
const F = 'C:\\Users\\sachR\\Downloads\\hotelbardost-backup-1794577716763 (1).db';
initSqlJs().then(SQL => {
  const d = new SQL.Database(fs.readFileSync(F));
  const all = (s, p = []) => { const st = d.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o; };
  console.log('tables (H1-ish):', JSON.stringify(all("SELECT id,table_number,floor_name,status FROM tables WHERE table_number='H1' OR table_number LIKE '%H1%' OR status<>'available'")));
  console.log('active-ish orders:', JSON.stringify(all("SELECT id,table_id,status,order_type,created_at,updated_at FROM orders WHERE status IN ('open','held','cancelled','kot_sent','bar_sent') ORDER BY updated_at DESC LIMIT 20")));
  console.log('items on those orders:', JSON.stringify(all("SELECT oi.order_id, COUNT(*) n, SUM(oi.quantity*oi.unit_price) total FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.status IN ('open','held','cancelled','kot_sent','bar_sent') GROUP BY oi.order_id")));
  console.log('orders on hall tables:', JSON.stringify(all("SELECT o.id,o.table_id,o.status,t.table_number,t.floor_name,o.updated_at FROM orders o JOIN tables t ON t.id=o.table_id WHERE t.floor_name LIKE '%all%' OR t.table_number LIKE 'H%' ORDER BY o.updated_at DESC LIMIT 15")));
  console.log('bills on those orders:', JSON.stringify(all('SELECT b.id,b.order_id,b.bill_number,b.is_voided,b.grand_total FROM bills b WHERE b.order_id IN (SELECT id FROM orders WHERE status IN (\'open\',\'held\',\'cancelled\'))')));
  d.close();
}).catch(e => console.log('ERR', e.message));
