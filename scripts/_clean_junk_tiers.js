// Delete legacy 'ac1' and 'home_delivery' tier rows from menu_item_prices —
// they predate the floor-name tiers and nothing in the app reads them.
// Live DB write — backup first. App must be CLOSED. Seed DB is report-only.
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')

const LIVE = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')
const SEED = path.join(process.cwd(), 'resources', 'seed', 'samindra.db')
const BACKUP = LIVE + '.pre-tierclean-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + '.bak'
const JUNK = ['ac1', 'home_delivery']

const tiersIn = (db) => {
  const st = db.prepare(`SELECT tier, COUNT(*) n FROM menu_item_prices GROUP BY tier ORDER BY tier`)
  const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o
}

initSqlJs().then(SQL => {
  // --- live DB: backup + delete ---
  fs.copyFileSync(LIVE, BACKUP)
  console.log('backup ->', BACKUP)
  const db = new SQL.Database(fs.readFileSync(LIVE))
  const run = (s, p = []) => { const st = db.prepare(s); st.bind(p); st.step(); st.free() }

  console.log('\nLIVE before:', JSON.stringify(tiersIn(db)))
  const before = tiersIn(db).filter(t => JUNK.includes(t.tier)).reduce((a, t) => a + t.n, 0)
  run(`DELETE FROM menu_item_prices WHERE tier IN ('ac1','home_delivery')`)
  fs.writeFileSync(LIVE, Buffer.from(db.export()))
  console.log(`deleted ${before} junk tier rows`)
  console.log('LIVE after :', JSON.stringify(tiersIn(db)))
  db.close()

  // --- seed DB: report only ---
  if (fs.existsSync(SEED)) {
    const sdb = new SQL.Database(fs.readFileSync(SEED))
    try {
      console.log('\nSEED tiers :', JSON.stringify(tiersIn(sdb)))
    } catch (e) {
      console.log('\nSEED: no menu_item_prices table (' + e.message + ')')
    }
    sdb.close()
  } else {
    console.log('\nSEED: not found at', SEED)
  }
}).catch(e => { console.log('ERR', e); process.exit(1) })
