const initSqlJs = require('sql.js');
const fs = require('fs');
const p = process.env.APPDATA + '\\samindra\\clients\\hotel-deepali\\samindra.db';
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(p));
  const q = (s,b)=>{const st=db.prepare(s);st.bind(b||[]);const o=[];while(st.step())o.push(st.getAsObject());st.free();return o;};
  for (const r of q(`SELECT b.id, b.bill_number, b.grand_total, b.payment_method, b.paid_at, b.khata_customer_name, b.khata_status, b.collected_at, b.collection_method, o.status order_status
    FROM bills b LEFT JOIN orders o ON o.id=b.order_id
    WHERE b.paid_at IS NOT NULL AND COALESCE(b.is_voided,0)=0 AND NOT EXISTS(SELECT 1 FROM payments p WHERE p.bill_id=b.id AND p.status='completed')`))
    console.log(JSON.stringify(r));
  console.log('\npartially-paid bills (payments < grand_total):');
  for (const r of q(`SELECT b.id, b.bill_number, b.grand_total, b.payment_method, SUM(p.amount) paid FROM bills b JOIN payments p ON p.bill_id=b.id AND p.status='completed'
    WHERE COALESCE(b.is_voided,0)=0 GROUP BY b.id HAVING paid < grand_total - 0.01`))
    console.log(' ', JSON.stringify(r));
  console.log('\nover-paid/multi-payment bills:');
  for (const r of q(`SELECT b.id, b.bill_number, COUNT(p.id) pays, GROUP_CONCAT(p.method) methods, SUM(p.amount) paid, b.grand_total FROM bills b JOIN payments p ON p.bill_id=b.id AND p.status='completed'
    WHERE COALESCE(b.is_voided,0)=0 GROUP BY b.id HAVING pays > 1`))
    console.log(' ', JSON.stringify(r));
  db.close();
});
