// WRITE — removes Anmol Spirits (12) + Kapil Alcotech LLP (13): foreign-seeded
// vendors from the Oct-29 TP import. Their 4 purchases are already 'cancelled'.
// Deletes: purchase_items → purchases → suppliers. stock_movements untouched
// (physical-count replay already landed; pool math must not change).
// Backs up live DB first. App MUST be closed (killed 11:3x).
const initSqlJs = require('sql.js')
const fs = require('fs')
const path = require('path')
const os = require('os')

const DB = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'sarovar', 'samindra.db')
const BAK = DB + '.pre-supplier-clean-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + '.bak'
fs.copyFileSync(DB, BAK)
console.log('backup:', BAK)

initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) }).then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const one = (q, ...a) => { const s = db.prepare(q); s.bind(a); const r = s.step() ? s.getAsObject() : null; s.free(); return r }
  const run = (q, ...a) => { const s = db.prepare(q); s.bind(a); s.run(); s.free() }

  const before = one(`SELECT
    (SELECT COUNT(*) FROM suppliers WHERE id IN (12,13)) sup,
    (SELECT COUNT(*) FROM purchases WHERE supplier_id IN (12,13)) pur,
    (SELECT COUNT(*) FROM purchase_items WHERE purchase_id IN (SELECT id FROM purchases WHERE supplier_id IN (12,13))) pi`)
  console.log('before:', JSON.stringify(before))

  db.run('BEGIN')
  try {
    run(`DELETE FROM purchase_items WHERE purchase_id IN (SELECT id FROM purchases WHERE supplier_id IN (12,13))`)
    run(`DELETE FROM purchases WHERE supplier_id IN (12,13)`)
    run(`DELETE FROM supplier_dues WHERE supplier_id IN (12,13)`)
    run(`DELETE FROM supplier_payments WHERE supplier_id IN (12,13)`)
    run(`DELETE FROM suppliers WHERE id IN (12,13)`)
    db.run('COMMIT')
  } catch (e) { db.run('ROLLBACK'); throw e }

  const after = one(`SELECT
    (SELECT COUNT(*) FROM suppliers WHERE id IN (12,13)) sup,
    (SELECT COUNT(*) FROM purchases WHERE supplier_id IN (12,13)) pur,
    (SELECT COUNT(*) FROM purchase_items WHERE purchase_id IN (SELECT id FROM purchases WHERE supplier_id IN (12,13))) pi`)
  console.log('after:', JSON.stringify(after))
  console.log('suppliers left:', JSON.stringify(one(`SELECT COUNT(*) n FROM suppliers`)))
  fs.writeFileSync(DB, Buffer.from(db.export()))
  db.close()
  console.log('DB written')
})
