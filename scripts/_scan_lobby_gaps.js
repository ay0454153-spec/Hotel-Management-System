// READ-ONLY: all menu items missing a 'lobby' tier (and any other canonical
// tier) while having sibling tier rows — the dup-row check found 2; tier
// counts suggest more.
const fs = require('fs')
const path = require('path')
const os = require('os')
const initSqlJs = require('sql.js')

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')
const CANON = ['ac', 'restaurant', 'lobby', 'counter', 'hut', 'parcel']

initSqlJs().then(SQL => {
  const tmp = path.join(os.tmpdir(), 'sar-lg-' + Date.now() + '.db')
  fs.copyFileSync(DB, tmp)
  const db = new SQL.Database(fs.readFileSync(tmp))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }

  const rows = all(`SELECT m.id, m.name, m.is_available,
      (SELECT GROUP_CONCAT(tier||'='||price,';') FROM menu_item_prices p WHERE p.menu_item_id=m.id) tiers
    FROM menu_items m`)
  const gaps = {}
  for (const r of rows) {
    const have = new Set((r.tiers || '').split(';').filter(Boolean).map(t => t.split('=')[0]))
    const missing = CANON.filter(t => !have.has(t))
    if (missing.length && have.size > 0) {
      for (const t of missing) (gaps[t] = gaps[t] || []).push(`[${r.id}] ${r.name}${r.is_available ? '' : ' (hidden)'}`)
    }
  }
  for (const t of CANON) {
    const g = gaps[t] || []
    console.log(`${t}: ${g.length} item(s) missing this tier`)
    g.forEach(x => console.log('   ', x))
  }
  db.close(); fs.unlinkSync(tmp)
}).catch(e => { console.log('ERR', e); process.exit(1) })
