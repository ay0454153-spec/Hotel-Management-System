// Probe INV-7 anomaly: bills with paid_at set but order status <> 'paid'
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

(async () => {
  const SQL = await initSqlJs();
  const p = process.env.PROD_COPY_DB ||
    path.join(process.env.TEMP, 'hotelbardost-p0-audit', 'samindra-prod-copy.db');
  const db = new SQL.Database(fs.readFileSync(p));

  const res = db.exec(`
    SELECT b.id as bill_id, b.bill_number, b.paid_at, b.payment_method, b.grand_total,
           b.is_voided, b.order_id, o.status as order_status, o.created_at as order_created
    FROM bills b LEFT JOIN orders o ON b.order_id = o.id
    WHERE b.paid_at IS NOT NULL AND o.status <> 'paid'
  `);
  if (!res.length) { console.log('no rows'); return; }
  const cols = res[0].columns;
  for (const row of res[0].values) {
    const o = Object.fromEntries(cols.map((c, i) => [c, row[i]]));
    console.log(JSON.stringify(o));
  }
  // Also: are there payments rows tied to these bills? (post-V1 ledger)
  const ids = res[0].values.map(r => r[0]);
  const res2 = db.exec(`SELECT bill_id, COUNT(*) c, SUM(amount) amt, MAX(status) st
    FROM payments WHERE bill_id IN (${ids.join(',')}) GROUP BY bill_id`);
  console.log('payments:', JSON.stringify(res2[0]?.values || 'none'));

  // Apply the v107 repair to the copy — billed→paid for non-voided paid bills.
  db.run(`UPDATE orders SET status = 'paid', updated_at = datetime('now','localtime')
          WHERE status = 'billed'
            AND id IN (SELECT order_id FROM bills
                       WHERE paid_at IS NOT NULL AND COALESCE(is_voided,0) = 0
                         AND order_id IS NOT NULL)`);
  fs.writeFileSync(p, Buffer.from(db.export()));
  const chk = db.exec(`SELECT COUNT(*) c FROM bills b LEFT JOIN orders o ON b.order_id=o.id
    WHERE b.paid_at IS NOT NULL AND COALESCE(b.is_voided,0)=0 AND o.status<>'paid'`);
  console.log('after repair, remaining anomalies:', chk[0]?.values[0][0]);
})();
