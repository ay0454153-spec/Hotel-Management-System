// Add missing 'lobby' tiers on the two dup rows — per menu1.csv:
//   [1146] Mw Water. 1l  -> 20   [1148] Cd Soda. 250 -> 30
// Applies to live sarovar DB and the git-tracked seed DB. Backups first.
// App must be CLOSED for the live write.
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')

const LIVE = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')
const SEED = path.join(process.cwd(), 'resources', 'seed', 'samindra.db')
const FIXES = [[1146, 20], [1148, 30]]

initSqlJs().then(SQL => {
  for (const [label, dbp] of [['LIVE', LIVE], ['SEED', SEED]]) {
    const bak = dbp + `.pre-lobbyfix-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.bak`
    fs.copyFileSync(dbp, bak)
    const db = new SQL.Database(fs.readFileSync(dbp))
    const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
    const run = (s, p = []) => { const st = db.prepare(s); st.bind(p); st.step(); st.free() }

    for (const [id, price] of FIXES) {
      const row = all(`SELECT name FROM menu_items WHERE id=?`, [id])[0]
      const ex = all(`SELECT price FROM menu_item_prices WHERE menu_item_id=? AND tier='lobby'`, [id])[0]
      if (!row) { console.log(`${label} [${id}] row not found — skipped`); continue }
      if (ex) { console.log(`${label} [${id}] ${row.name} already has lobby=${ex.price} — skipped`); continue }
      run(`INSERT INTO menu_item_prices (menu_item_id, tier, price) VALUES (?, 'lobby', ?)`, [id, price])
      console.log(`${label} [${id}] ${row.name} -> lobby=${price} added`)
    }
    fs.writeFileSync(dbp, Buffer.from(db.export()))

    // verify
    for (const [id] of FIXES) {
      const t = all(`SELECT GROUP_CONCAT(tier||'='||price,';') tiers FROM menu_item_prices WHERE menu_item_id=?`, [id])[0]
      console.log(`${label} [${id}] now: ${t.tiers}`)
    }
    console.log(`${label} backup -> ${bak}\n`)
    db.close()
  }
}).catch(e => { console.log('ERR', e); process.exit(1) })
