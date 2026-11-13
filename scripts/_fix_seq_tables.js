// FINAL FIX: dedupe bill_sequences (one row per prefix) + reset stale
// table statuses (occupied/billing -> available) if no open order sits on them.
// Usage: node _fix_seq_tables.js [--apply]
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
const APPLY = process.argv.includes('--apply')
initSqlJs().then(SQL => {
  if (APPLY) fs.copyFileSync(DB, DB + '.seqtables.bak')
  const db = new SQL.Database(fs.readFileSync(DB))
  const q = s => db.exec(s)[0]?.values || []
  const run = s => { if (APPLY) db.run(s) }

  // dup seq rows: keep lowest id per prefix
  const dupIds = q(`SELECT id FROM bill_sequences WHERE id NOT IN (SELECT MIN(id) FROM bill_sequences GROUP BY prefix)`).map(r => r[0])
  console.log('dup seq rows to remove:', dupIds)
  if (APPLY) for (const id of dupIds) db.run(`DELETE FROM bill_sequences WHERE id=${id}`)

  // stale table status: occupied/billing tables — check open orders first
  const occ = q(`SELECT id,table_number,status FROM tables WHERE status IN ('occupied','billing')`)
  const oc = db.exec('PRAGMA table_info(orders)')[0].values.map(r => r[1])
  const openStatus = oc.includes('status') ? "status IN ('open','active','pending','billed','new','serving')" : '1=0'
  const openByTable = new Set(q(`SELECT DISTINCT table_id FROM orders WHERE ${openStatus} AND table_id IS NOT NULL`).map(r => r[0]))
  console.log('tables with non-available status:', occ.length)
  occ.forEach(([id, tn, st]) => console.log(`  #${id} ${tn} ${st} open_order=${openByTable.has(id)}`))
  const safeReset = occ.filter(([id]) => !openByTable.has(id)).map(([id]) => id)
  console.log('safe to reset (no open order):', safeReset.length)
  if (APPLY) for (const id of safeReset) db.run(`UPDATE tables SET status='available', current_waiter_id=NULL WHERE id=${id}`)

  if (APPLY) { fs.writeFileSync(DB, Buffer.from(db.export())); console.log('APPLIED — backup: .seqtables.bak') }
  else console.log('DRY RUN')
  db.close()
})
