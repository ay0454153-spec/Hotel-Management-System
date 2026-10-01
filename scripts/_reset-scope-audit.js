// READ-ONLY audit: counts every table relevant to the selective data-reset
// feature on the ACTIVE client DB. Never writes, never saves.
// Run: node scripts/_reset-scope-audit.js
const path = require('path')
const fs = require('fs')
const initSqlJs = require('sql.js')

async function main() {
  const root = path.join(process.env.APPDATA, 'samindra')
  let active = 'default'
  try { active = JSON.parse(fs.readFileSync(path.join(root, 'client.json'), 'utf8')).active || 'default' } catch {}
  const dbPath = active === 'default'
    ? path.join(root, 'samindra.db')
    : path.join(root, 'clients', active, 'samindra.db')
  if (!fs.existsSync(dbPath)) { console.log('DB not found:', dbPath); return }

  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(dbPath))

  const q = (sql) => {
    try {
      const s = db.prepare(sql)
      let rows = []
      while (s.step()) rows.push(s.getAsObject())
      s.free()
      return rows
    } catch (e) { return [{ err: e.message }] }
  }
  const n = (t) => { const r = q(`SELECT COUNT(*) c FROM ${t}`); return r[0]?.c ?? r[0]?.err }
  const pad = (s, w = 34) => String(s).padEnd(w)

  console.log(`\n=== ACTIVE DB: ${dbPath} ===`)
  console.log(`restaurant: ${q("SELECT value v FROM settings WHERE key='restaurant_name'")[0]?.v}`)

  console.log('\n--- SCOPE: Bills & sales history ---')
  console.log(pad('bills'), n('bills'), '   by status:', JSON.stringify(q('SELECT khata_status s, COUNT(*) c FROM bills GROUP BY khata_status')))
  console.log(pad('  paid / unpaid split'), '', JSON.stringify(q("SELECT CASE WHEN paid_at IS NULL THEN 'unpaid' ELSE 'paid' END s, COUNT(*) c, SUM(grand_total) total FROM bills GROUP BY s")))
  console.log(pad('  voided'), q('SELECT COUNT(*) c FROM bills WHERE is_voided=1')[0]?.c)
  console.log(pad('bill_items'), n('bill_items'))
  console.log(pad('payments (khata collections)'), n('payments'))
  console.log(pad('legacy_payment_reviews'), n('legacy_payment_reviews'))
  console.log(pad('legacy_anomalies'), n('legacy_anomalies'))
  console.log(pad('bill_sequences'), n('bill_sequences'))

  console.log('\n--- SCOPE: Orders & KOT (operational) ---')
  console.log(pad('orders'), n('orders'), '   by status:', JSON.stringify(q('SELECT status s, COUNT(*) c FROM orders GROUP BY status')))
  console.log(pad('order_items'), n('order_items'))
  console.log(pad('kot_tickets'), n('kot_tickets'), '  kot_items', n('kot_items'))
  console.log(pad('bar_orders'), n('bar_orders'), '  bar_order_items', n('bar_order_items'))

  console.log('\n--- SCOPE: Customers & khata ---')
  console.log(pad('customers'), n('customers'), '   groups:', n('customer_groups'))
  console.log(pad('  bills on khata (unpaid)'), q("SELECT COUNT(*) c, SUM(grand_total) due FROM bills WHERE paid_at IS NULL AND is_voided=0")[0] ? JSON.stringify(q("SELECT COUNT(*) c, SUM(grand_total) due FROM bills WHERE paid_at IS NULL AND is_voided=0")) : '')

  console.log('\n--- SCOPE: Expenses ---')
  console.log(pad('expenses'), n('expenses'), '   by status:', JSON.stringify(q('SELECT status s, COUNT(*) c, SUM(amount) amt FROM expenses GROUP BY status')))
  console.log(pad('expense_categories (kept)'), n('expense_categories'))

  console.log('\n--- SCOPE: Shifts ---')
  console.log(pad('shifts'), n('shifts'), '   open:', q('SELECT COUNT(*) c FROM shifts WHERE closing_time IS NULL')[0]?.c)

  console.log('\n--- SCOPE: Staff users ---')
  console.log(pad('users total'), n('users'), '   by role:', JSON.stringify(q('SELECT role s, COUNT(*) c, SUM(is_active) act FROM users GROUP BY role')))
  console.log(pad('  non-owner (deletable)'), q("SELECT COUNT(*) c FROM users WHERE role<>'owner'")[0]?.c)

  console.log('\n--- SCOPE: Table layout ---')
  console.log(pad('tables'), n('tables'), '   floors:', JSON.stringify(q('SELECT floor_name f, COUNT(*) c FROM tables GROUP BY floor_name')))

  console.log('\n--- NEVER-TOUCH (verify counts) ---')
  console.log(pad('inventory_items'), n('inventory_items'), '  liquor:', q('SELECT COUNT(*) c FROM inventory_items WHERE is_liquor=1')[0]?.c)
  console.log(pad('stock_movements'), n('stock_movements'), '   by ref:', JSON.stringify(q('SELECT reference_type s, COUNT(*) c FROM stock_movements GROUP BY reference_type')))
  console.log(pad('purchases'), n('purchases'), '   by status:', JSON.stringify(q('SELECT status s, COUNT(*) c FROM purchases GROUP BY status')), '  excise_exempt:', q('SELECT COUNT(*) c FROM purchases WHERE excise_exempt=1')[0]?.c)
  console.log(pad('purchase_items'), n('purchase_items'))
  console.log(pad('suppliers'), n('suppliers'))
  console.log(pad('menu_items'), n('menu_items'), '  categories:', n('categories'))
  console.log(pad('recipes'), n('recipes'), '  recipe_ingredients:', n('recipe_ingredients'))
  console.log(pad('settings keys'), n('settings'), '  hide_non_tp =', q("SELECT value v FROM settings WHERE key='hide_non_tp'")[0]?.v)

  db.close()
}

main().catch(e => { console.error(e); process.exit(1) })
