// READ-ONLY: khata bill state — is paid_at set after collection?
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', process.argv[2] || 'sarovar', 'samindra.db')

initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  const rows = all(`
    SELECT b.id, b.bill_number, b.grand_total, b.payment_method,
           b.khata_status, b.khata_customer_name,
           b.billed_at, b.paid_at, b.collected_at, b.is_voided,
           COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.bill_id = b.id AND p.status='completed'),0) AS paid_sum,
           (SELECT COUNT(*) FROM payments p WHERE p.bill_id = b.id) AS pay_rows
    FROM bills b
    WHERE b.khata_status IS NOT NULL
    ORDER BY b.id DESC LIMIT 15`)
  console.log(JSON.stringify(rows, null, 1))
  const cols = all(`PRAGMA table_info(bills)`).map(c => c.name).filter(n => /khata|paid|billed|collect/.test(n))
  console.log('cols:', JSON.stringify(cols))
  db.close()
}).catch(e => { console.log('ERR', e.message); process.exit(1) })
