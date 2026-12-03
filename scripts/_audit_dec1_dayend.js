const fs = require('fs');
const initSqlJs = require('sql.js');
const DBP = 'C:/Users/sachR/Downloads/hotelbardost-backup-1796041897365.db';
(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DBP));
  const all = (q, p = []) => { const s = db.prepare(q); s.bind(p); const r = []; while (s.step()) r.push(s.getAsObject()); s.free(); return r; };
  console.log('--- reporting_periods ---');
  try { all(`SELECT * FROM reporting_periods ORDER BY rowid DESC LIMIT 10`).forEach(r => console.log(JSON.stringify(r))); } catch (e) { console.log('ERR', e.message); }
  console.log('--- bills recent (id, number, status, pay status, total, created/paid) ---');
  all(`SELECT id,bill_number,status,payment_status,grand_total,is_voided,created_at,paid_at FROM bills ORDER BY id DESC LIMIT 15`).forEach(r => console.log(JSON.stringify(r)));
  console.log('--- orders open ---');
  all(`SELECT id,table_id,status,created_at FROM orders WHERE status IN ('open','billed') ORDER BY id DESC LIMIT 10`).forEach(r => console.log(JSON.stringify(r)));
  console.log('--- daily_register_reports ---');
  try { all(`SELECT * FROM daily_register_reports ORDER BY rowid DESC LIMIT 5`).forEach(r => console.log(JSON.stringify(r))); } catch (e) { console.log('ERR', e.message); }
})();
