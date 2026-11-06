// One-time seed strip: turns the Sarovar seed into a clean client-install DB.
// Wipes identity (users/setup flag) + ALL transactional history; keeps the
// catalog: menu_items, menu_item_prices, categories, inventory_items (+stock),
// pegs, external ids, suppliers, tables, tax profiles, mrp_history, settings.
// Operates ONLY on resources/seed/samindra.db — live client DBs untouched.
const initSqlJs = require('sql.js')
const fs = require('fs')

const SEED = 'resources/seed/samindra.db'

const WIPE = [
  // identity / device / cloud
  'users', 'lan_devices', 'cloud_uploads',
  // billing + orders
  'bills', 'bill_items', 'bill_sequences', 'payments',
  'orders', 'order_items', 'order_v2_status',
  'bar_orders', 'bar_order_items',
  // stock + purchase history
  'stock_movements', 'purchases', 'purchase_items',
  // shifts / reporting / misc txn
  'shifts', 'reporting_periods', 'daily_register_items',
  'customers', 'expenses', 'audit_events',
  'commercial_idempotency_keys',
]

initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(SEED))
  const report = []
  for (const t of WIPE) {
    try {
      db.run(`DELETE FROM "${t}"`)
      const s = db.prepare('SELECT changes() c'); s.step()
      report.push(`${t.padEnd(30)} deleted ${s.getAsObject().c}`); s.free()
    } catch (e) {
      report.push(`${t.padEnd(30)} SKIP (${e.message})`)
    }
  }
  // Reset autoincrement counters for wiped tables so new client starts at 1.
  for (const t of WIPE) {
    try { db.run(`DELETE FROM sqlite_sequence WHERE name='${t}'`) } catch (_) {}
  }
  // First-run gate: wizard must run on client PC.
  db.run("UPDATE settings SET value='false' WHERE key='setup_complete'")
  // Identity fields the wizard re-asks — clear so nothing stale shows.
  for (const k of ['restaurant_name', 'restaurant_address', 'restaurant_phone',
                   'restaurant_email', 'restaurant_gstin', 'owner_name', 'owner_email']) {
    db.run('DELETE FROM settings WHERE key=?', [k])
  }
  for (const line of report) console.log(line)
  const chk = db.prepare("SELECT value FROM settings WHERE key='setup_complete'")
  console.log('setup_complete →', chk.step() ? chk.getAsObject().value : '(unset)')
  chk.free()
  fs.writeFileSync(SEED, Buffer.from(db.export()))
  db.close()
  console.log('seed written:', fs.statSync(SEED).size, 'bytes')
})
