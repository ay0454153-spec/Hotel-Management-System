// Probe the persisted stress DB — khata method names, unpaid totals, pool detail.
const initSqlJs = require('sql.js');
const fs = require('fs'), path = require('path'), os = require('os');

initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) }).then(S => {
  const db = new S.Database(fs.readFileSync(path.join(os.tmpdir(), 'samindra-stress-60d', 'samindra', 'clients', 'default', 'samindra.db')));
  const all = (q, p = []) => { const s = db.prepare(q); s.bind(p); const r = []; while (s.step()) r.push(s.getAsObject()); s.free(); return r; };
  const J = o => JSON.stringify(o);

  console.log('payment methods:', J(all(`SELECT payment_method m, COUNT(*) c, ROUND(SUM(grand_total),0) t FROM bills WHERE COALESCE(is_voided,0)=0 GROUP BY m`)));
  console.log('payments table:', J(all(`SELECT method m, COUNT(*) c, ROUND(SUM(amount),0) t FROM payments GROUP BY method`)));
  console.log('bills without payment rows:', J(all(`SELECT COUNT(*) c, ROUND(SUM(grand_total),0) t FROM bills b WHERE COALESCE(is_voided,0)=0 AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.bill_id=b.id)`)));
  console.log('negative stock rows:', J(all(`SELECT name, store_stock st, counter_stock ct, current_stock cur FROM inventory_items WHERE store_stock < -0.01 OR counter_stock < -0.01`)));
  console.log('void restores:', J(all(`SELECT reason, COUNT(*) c, ROUND(SUM(quantity),2) q FROM stock_movements WHERE is_reversal=1 GROUP BY reason`)));
  db.close();
});
