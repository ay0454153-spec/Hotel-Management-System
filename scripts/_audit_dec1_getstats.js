const fs = require('fs');
const initSqlJs = require('sql.js');
const DBP = 'C:/Users/sachR/Downloads/hotelbardost-backup-1796041897365.db';
(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DBP));
  const all = (q, p = []) => { const s = db.prepare(q); s.bind(p); const r = []; while (s.step()) r.push(s.getAsObject()); s.free(); return r; };
  const cols = (t) => all(`PRAGMA table_info(${t})`).map(c => c.name);
  console.log('payments cols:', JSON.stringify(cols('payments')));
  console.log('expenses cols:', JSON.stringify(cols('expenses')));
  // simulate getStats for shift 2 (open since 2026-11-27 15:46:28)
  const windowStart = '2026-11-27 15:46:28';
  const endTime = all("SELECT datetime('now','localtime') t")[0].t;
  console.log('endTime', endTime);
  try {
    const stats = all(`SELECT COUNT(*) bill_count, COALESCE(SUM(grand_total),0) total_sales, COALESCE(SUM(food_subtotal),0) food_sales, COALESCE(SUM(liquor_subtotal),0) liquor_sales FROM bills WHERE paid_at >= ? AND paid_at <= ? AND COALESCE(is_voided,0)=0`, [windowStart, endTime]);
    console.log('stats', JSON.stringify(stats));
  } catch (e) { console.log('stats ERR', e.message); }
  try {
    const cash = all(`SELECT COALESCE(SUM(CASE WHEN p.status='refunded' THEN -p.amount ELSE p.amount END),0) cash_sales FROM payments p JOIN bills b ON p.bill_id=b.id WHERE p.method='cash' AND p.status IN ('completed','refunded') AND p.created_at >= ? AND p.created_at <= ? AND COALESCE(b.is_voided,0)=0`, [windowStart, endTime]);
    console.log('cash', JSON.stringify(cash));
  } catch (e) { console.log('cash ERR', e.message); }
  try {
    const exp = all(`SELECT COALESCE(SUM(amount),0) cash_expenses, COUNT(*) cash_expense_count FROM expenses WHERE payment_method='cash' AND status != 'void' AND (shift_id = 2 OR (shift_id IS NULL AND created_at >= ? AND created_at <= ?))`, [windowStart, endTime]);
    console.log('exp', JSON.stringify(exp));
  } catch (e) { console.log('exp ERR', e.message); }
  console.log('--- payments recent ---');
  try { all(`SELECT * FROM payments ORDER BY id DESC LIMIT 12`).forEach(r => console.log(JSON.stringify(r))); } catch (e) { console.log('ERR', e.message); }
})();
