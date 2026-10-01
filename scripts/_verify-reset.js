// READ-ONLY verify: loads the active client DB into memory (never saves) and
// replays the exact delete order maintenance.js uses, asserting results.
// Run: node scripts/_verify-reset.js
const path = require('path')
const fs = require('fs')
const initSqlJs = require('sql.js')

const SCOPES = {
  bills:     ['legacy_payment_reviews', 'legacy_anomalies', 'payments', 'bill_items', 'bills'],
  orders:    ['bar_order_items', 'bar_orders', 'kot_items', 'kot_tickets', 'order_items', 'orders'],
  customers: ['customers', 'customer_groups'],
  expenses:  ['expenses'],
  shifts:    ['shifts'],
  staff:     [],
  layout:    ['tables'],
}
const SCOPE_ORDER = ['bills', 'orders', 'expenses', 'shifts', 'customers', 'staff', 'layout']
const NEVER = ['inventory_items', 'stock_movements', 'purchases', 'purchase_items', 'suppliers',
  'menu_items', 'categories', 'recipes', 'recipe_ingredients', 'settings', 'schema_version']

async function main() {
  const root = path.join(process.env.APPDATA, 'samindra')
  const active = JSON.parse(fs.readFileSync(path.join(root, 'client.json'), 'utf8')).active
  const dbPath = path.join(root, 'clients', active, 'samindra.db')
  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(dbPath))
  // Match production behaviour: FK enforcement ON as schema declares.
  db.exec('PRAGMA foreign_keys=ON')

  const one = (sql, p = []) => { const s = db.prepare(sql); s.bind(p); const r = s.step() ? s.getAsObject() : null; s.free(); return r }
  const exists = (t) => !!one("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", [t])
  const cnt = (t) => exists(t) ? (one(`SELECT COUNT(*) c FROM ${t}`)?.c ?? 0) : null

  let pass = 0, fail = 0
  const check = (name, cond, extra = '') => {
    if (cond) { pass++; console.log('  PASS', name) }
    else { fail++; console.log('  FAIL', name, extra) }
  }

  const before = {}
  for (const t of NEVER) before[t] = cnt(t)
  const ownersBefore = one("SELECT COUNT(*) c FROM users WHERE role='owner'")?.c

  // --- FK violation probe: does deleting bills→orders in our order work? ---
  console.log('== Replaying full-scope delete (in-memory only) ==')
  const errors = []
  db.exec('BEGIN')
  try {
    for (const key of SCOPE_ORDER) {
      if (key === 'staff') { db.exec("DELETE FROM users WHERE role <> 'owner'"); continue }
      for (const t of SCOPES[key]) {
        if (!exists(t)) { console.log(`  skip (missing): ${t}`); continue }
        db.exec(`DELETE FROM ${t}`)
      }
    }
    db.exec('DELETE FROM bill_sequences')
    db.exec("DELETE FROM sqlite_sequence WHERE name IN ('bills','orders')")
    db.exec('COMMIT')
  } catch (e) {
    errors.push(e.message)
    db.exec('ROLLBACK')
  }
  check('all-scope delete commits without error', errors.length === 0, errors.join('; '))

  // Assert empties
  for (const t of ['bills', 'bill_items', 'payments', 'orders', 'order_items', 'customers', 'shifts', 'tables']) {
    check(`${t} empty`, cnt(t) === 0, `got ${cnt(t)}`)
  }
  check('non-owner users deleted', one("SELECT COUNT(*) c FROM users WHERE role<>'owner'")?.c === 0)
  check('owners preserved', one("SELECT COUNT(*) c FROM users WHERE role='owner'")?.c === ownersBefore)

  // Never-touch tables unchanged
  for (const t of NEVER) {
    check(`${t} untouched`, cnt(t) === before[t], `before=${before[t]} after=${cnt(t)}`)
  }

  // FK integrity still enforced post-wipe (probe: insert orphan order_item)
  let fkCaught = false
  try { db.exec('BEGIN'); db.exec("INSERT INTO order_items (order_id, item_name) VALUES (99999,'x')"); db.exec('COMMIT') } catch (e) { fkCaught = true; db.exec('ROLLBACK') }
  check('FK still enforced (orphan order_item rejected)', fkCaught)

  db.close()
  console.log(`\n${pass} pass, ${fail} fail`)
  process.exit(fail ? 1 : 0)
}

main().catch(e => { console.error(e); process.exit(1) })
