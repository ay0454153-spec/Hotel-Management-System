const initSqlJs = require('sql.js');
const fs = require('fs');
const p = process.env.APPDATA + '\\samindra\\clients\\hotel-deepali\\samindra.db';
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(p));
  const q = (s,b)=>{const st=db.prepare(s);st.bind(b||[]);const o=[];while(st.step())o.push(st.getAsObject());st.free();return o;};
  console.log('bills cols:', q("SELECT name FROM pragma_table_info('bills')").map(r=>r.name).join(','));
  console.log('\npayments cols:', q("SELECT name FROM pragma_table_info('payments')").map(r=>r.name).join(','));
  console.log('\n== bills.payment_method (paid, non-voided, 2d) ==');
  for (const r of q(`SELECT COALESCE(payment_method,'«NULL»') m, COUNT(*) n, SUM(grand_total) t FROM bills
    WHERE date(paid_at) BETWEEN date('now','localtime','-1 day') AND date('now','localtime') AND COALESCE(is_voided,0)=0 GROUP BY payment_method`))
    console.log(`  ${r.m}: ${r.n} bills, ₹${r.t.toFixed(0)}`);
  console.log('\n== payments.method (completed, 2d) ==');
  for (const r of q(`SELECT COALESCE(method,'«NULL»') m, COUNT(*) n, SUM(amount) t FROM payments
    WHERE date(COALESCE(completed_at,created_at)) BETWEEN date('now','localtime','-1 day') AND date('now','localtime') AND status='completed' GROUP BY method`))
    console.log(`  ${r.m}: ${r.n} rows, ₹${r.t.toFixed(0)}`);
  console.log('\nbills paid_at set but no payments row:', q(`SELECT COUNT(*) n FROM bills b WHERE b.paid_at IS NOT NULL AND COALESCE(b.is_voided,0)=0 AND NOT EXISTS(SELECT 1 FROM payments p WHERE p.bill_id=b.id AND p.status='completed')`)[0].n);
  console.log('payments total vs bills paid total (2d):');
  console.log(' ', JSON.stringify(q(`SELECT (SELECT SUM(grand_total) FROM bills WHERE date(paid_at) BETWEEN date('now','localtime','-1 day') AND date('now','localtime') AND COALESCE(is_voided,0)=0) bills, (SELECT SUM(amount) FROM payments WHERE date(COALESCE(completed_at,created_at)) BETWEEN date('now','localtime','-1 day') AND date('now','localtime') AND status='completed') pays`)[0]));
  console.log('\nkhata schema:', q("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%khata%'").map(r=>r.name).join(','));
  console.log('bills on khata/credit (is_credit or khata cols):');
  const bc = q("SELECT name FROM pragma_table_info('bills')").map(r=>r.name);
  console.log('  candidate cols:', bc.filter(n=>/credit|khata|cust/i.test(n)).join(','));
  db.close();
});
