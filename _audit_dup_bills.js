// Audit: duplicate bills — same order billed twice, or same table+total in quick succession
const initSqlJs = require('sql.js')
const fs = require('fs')
const path = require('path')
const dbPath = path.join(process.env.APPDATA, 'samindra', 'samindra.db')

;(async () => {
  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(dbPath))

  console.log('=== same order_id with >1 non-voided bill ===')
  const dupOrder = db.exec(`SELECT order_id, COUNT(*) c, GROUP_CONCAT(id) bill_ids, GROUP_CONCAT(bill_number) nums
    FROM bills WHERE COALESCE(is_voided,0)=0 AND order_id IS NOT NULL
    GROUP BY order_id HAVING c > 1 ORDER BY c DESC`)
  ;(dupOrder[0]?.values || []).forEach(r => console.log(r.join(' | ')))
  if (!dupOrder[0]?.values?.length) console.log('(none)')

  console.log('\n=== same table + same grand_total, bills within 5 min ===')
  const dupTable = db.exec(`SELECT b1.id, b1.bill_number, b2.id, b2.bill_number, b1.grand_total, b1.order_id, b2.order_id, b1.billed_at, b2.billed_at
    FROM bills b1 JOIN bills b2 ON b1.id < b2.id
      AND COALESCE(b1.is_voided,0)=0 AND COALESCE(b2.is_voided,0)=0
      AND b1.grand_total = b2.grand_total
      AND ABS(strftime('%s', b2.billed_at) - strftime('%s', b1.billed_at)) < 300
      AND (b1.order_id = b2.order_id OR b1.order_id IN (SELECT id FROM orders WHERE table_id = (SELECT table_id FROM orders WHERE id = b2.order_id)))
    ORDER BY b1.id DESC LIMIT 20`)
  ;(dupTable[0]?.values || []).forEach(r => console.log(r.join(' | ')))
  if (!dupTable[0]?.values?.length) console.log('(none)')

  console.log('\n=== last 15 bills (id, number, order, total, voided, paid) ===')
  const recent = db.exec(`SELECT b.id, b.bill_number, b.order_id, o.table_id, b.grand_total, COALESCE(b.is_voided,0), b.paid_at, b.billed_at
    FROM bills b LEFT JOIN orders o ON o.id = b.order_id ORDER BY b.id DESC LIMIT 15`)
  ;(recent[0]?.values || []).forEach(r => console.log(r.join(' | ')))

  console.log('\n=== orders with >1 bill row ever (incl voided) ===')
  const allDup = db.exec(`SELECT order_id, COUNT(*) c, GROUP_CONCAT(id || ':' || COALESCE(is_voided,0)) bills
    FROM bills WHERE order_id IS NOT NULL GROUP BY order_id HAVING c > 1`)
  ;(allDup[0]?.values || []).forEach(r => console.log(r.join(' | ')))
  if (!allDup[0]?.values?.length) console.log('(none)')

  console.log('\ndone')
})()
