// One-shot probe: cloud-approval gateByApproval semantics on an in-memory DB.
const initSqlJs = require('sql.js')
const ap = require('../electron/cloud/approvals')

initSqlJs().then(SQL => {
  const db = new SQL.Database()
  db.run(`CREATE TABLE cloud_approvals (
    request_id TEXT PRIMARY KEY, kind TEXT, payload TEXT,
    status TEXT DEFAULT 'pending', requested_by TEXT, decided_by TEXT,
    decided_at TEXT, result TEXT, created_at TEXT)`)
  const g = (id, k) => ap.gateByApproval(db, id, k)
  const ins = (id, status) =>
    db.run(`INSERT INTO cloud_approvals VALUES ('${id}','bill_void','{}','${status}','s','o',NULL,NULL,'')`)

  console.log('no-id          :', JSON.stringify(g(null, 'bill_void')))
  console.log('missing        :', JSON.stringify(g('nope', 'bill_void')))

  ins('r1', 'approved')
  console.log('approved match :', JSON.stringify(g('r1', 'bill_void')))
  console.log('r1 reuse       :', JSON.stringify(g('r1', 'bill_void')))

  ins('r2', 'approved')
  console.log('wrong kind     :', JSON.stringify(g('r2', 'sales_return')))
  const st = db.exec("SELECT status FROM cloud_approvals WHERE request_id='r2'")
  console.log('r2 not burned  :', st[0].values[0][0])

  ins('r3', 'pending')
  console.log('pending        :', JSON.stringify(g('r3', 'bill_void')))

  // ARG_BUILDERS sanity — positional args for each kind
  for (const k of ap.KINDS) {
    const args = ap.ARG_BUILDERS[k]({ billId: 5, items: [], reason: 'x', refundMethod: 'cash', reopen: false }, 'req-9')
    console.log(`args ${k}:`, JSON.stringify(args))
  }
}).catch(e => { console.error('ERR', e.message); process.exit(1) })
