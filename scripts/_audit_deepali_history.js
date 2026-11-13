// READ-ONLY: characterize transaction history — is it client-real or dev/test residue?
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }

  const bcols = all('PRAGMA table_info(bills)').map(c => c.name)
  console.log('bills cols:', bcols.join(','))
  console.log('== BILLS: count + total by month ==')
  all(`SELECT substr(COALESCE(paid_at,billed_at),1,7) mo, SUM(is_voided) voided, COUNT(*) n, ROUND(SUM(grand_total),0) amt FROM bills GROUP BY mo ORDER BY mo`)
    .forEach(r => console.log(' ', JSON.stringify(r)))
  console.log('bills total:', JSON.stringify(all('SELECT COUNT(*) n, ROUND(SUM(grand_total),0) amt FROM bills')[0]))

  console.log('\n== bills detail sample (first 5 + last 5) ==')
  const bpick = ['id', 'bill_number', 'grand_total', 'paid_at', 'payment_method', 'is_voided', 'billed_at', 'created_by', 'table_label'].filter(c => bcols.includes(c)).join(',')
  all(`SELECT ${bpick} FROM bills ORDER BY COALESCE(paid_at,billed_at) LIMIT 5`).forEach(r => console.log(' ', JSON.stringify(r)))
  all(`SELECT ${bpick} FROM bills ORDER BY COALESCE(paid_at,billed_at) DESC LIMIT 5`).forEach(r => console.log(' ', JSON.stringify(r)))

  console.log('\n== ORDERS by month ==')
  all(`SELECT substr(created_at,1,7) mo, COUNT(*) n FROM orders GROUP BY mo ORDER BY mo`).forEach(r => console.log(' ', JSON.stringify(r)))

  console.log('\n== PURCHASES (all — are these real supplier bills?) ==')
  const pcols = all('PRAGMA table_info(purchases)').map(c => c.name)
  const ppick = ['id', 'supplier_id', 'invoice_no', 'invoice_number', 'status', 'total', 'total_amount', 'created_at', 'invoice_date', 'tp_number'].filter(c => pcols.includes(c)).join(',')
  all(`SELECT ${ppick} FROM purchases ORDER BY created_at`).forEach(r => console.log(' ', JSON.stringify(r)))

  console.log('\n== STOCK_MOVEMENTS by reason/kind ==')
  const cols = all('PRAGMA table_info(stock_movements)').map(c => c.name)
  console.log('cols:', cols.join(','))
  const kcol = cols.includes('kind') ? 'kind' : (cols.includes('movement_type') ? 'movement_type' : null)
  if (kcol) all(`SELECT ${kcol} k, COUNT(*) n FROM stock_movements GROUP BY ${kcol} ORDER BY n DESC`).forEach(r => console.log(' ', JSON.stringify(r)))
  const rcol = cols.includes('reason') ? 'reason' : null
  if (rcol) all(`SELECT ${rcol} r, COUNT(*) n FROM stock_movements GROUP BY ${rcol} ORDER BY n DESC LIMIT 15`).forEach(r => console.log(' ', JSON.stringify(r)))
  all(`SELECT substr(created_at,1,10) d, COUNT(*) n FROM stock_movements GROUP BY d ORDER BY d`).forEach(r => console.log('  day', JSON.stringify(r)))

  console.log('\n== BAR ORDERS / KOT by month ==')
  all(`SELECT substr(created_at,1,7) mo, COUNT(*) n FROM bar_orders GROUP BY mo`).forEach(r => console.log('  bar_orders', JSON.stringify(r)))
  all(`SELECT substr(created_at,1,7) mo, COUNT(*) n FROM kot_tickets GROUP BY mo`).forEach(r => console.log('  kots', JSON.stringify(r)))

  console.log('\n== SHIFTS ==')
  all('SELECT * FROM shifts LIMIT 7').forEach(r => console.log(' ', JSON.stringify(r).slice(0, 220)))

  console.log('\n== USERS / CUSTOMERS / LAN DEVICES ==')
  const ucols = all('PRAGMA table_info(users)').map(c => c.name)
  console.log('  users cols:', ucols.join(','))
  all(`SELECT * FROM users`).forEach(r => { const x = { ...r }; delete x.pin; delete x.pin_hash; delete x.password; console.log('  user', JSON.stringify(x).slice(0, 200)) })
  all('SELECT * FROM customers').forEach(r => console.log('  cust', JSON.stringify(r).slice(0, 220)))
  all('SELECT * FROM lan_devices').forEach(r => console.log('  dev', JSON.stringify(r).slice(0, 220)))
  all('SELECT * FROM customer_groups').forEach(r => console.log('  grp', JSON.stringify(r).slice(0, 160)))

  console.log('\n== bill_sequences ==')
  all('SELECT * FROM bill_sequences').forEach(r => console.log(' ', JSON.stringify(r)))

  console.log('\n== expenses ==')
  all('SELECT * FROM expenses').forEach(r => console.log(' ', JSON.stringify(r).slice(0, 220)))

  console.log('\n== customer_groups / suppliers (first few) ==')
  all('SELECT * FROM customer_groups').forEach(r => console.log('  grp', JSON.stringify(r).slice(0, 160)))
  all('SELECT id,name FROM suppliers LIMIT 16').forEach(r => console.log('  sup', JSON.stringify(r)))

  console.log('\n== today (Nov 13) activity — last test run? ==')
  const ocols = all('PRAGMA table_info(orders)').map(c => c.name)
  const amtcol = ocols.includes('total_amount') ? 'total_amount' : (ocols.includes('total') ? 'total' : 'id*0')
  all(`SELECT 'bill' t, id, grand_total v, paid_at ts FROM bills WHERE COALESCE(paid_at,billed_at) LIKE '2026-11-13%'`).forEach(r => console.log(' ', JSON.stringify(r)))
  all(`SELECT 'order' t, id, ${amtcol} v, created_at ts FROM orders WHERE created_at LIKE '2026-11-13%'`).forEach(r => console.log(' ', JSON.stringify(r)))
  all(`SELECT 'movt' t, id, quantity v, created_at ts FROM stock_movements WHERE created_at LIKE '2026-11-13%'`).forEach(r => console.log(' ', JSON.stringify(r)))

  db.close()
}).catch(e => { console.log('ERR', e.message); process.exit(1) })
