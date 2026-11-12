// READ-ONLY compact: user count + identity settings in seed DB.
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const SEED = path.join(process.cwd(), 'resources', 'seed', 'samindra.db')

initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(SEED))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  const cols = all(`PRAGMA table_info(users)`).map(c => c.name)
  const users = all(`SELECT * FROM users`)
  const tables = all(`SELECT COUNT(*) n FROM tables`)[0].n
  const tiers = all(`SELECT DISTINCT tier FROM menu_item_prices ORDER BY tier`).map(t => t.tier)
  const sget = k => (all(`SELECT value FROM settings WHERE key=?`, [k])[0] || {}).value
  const out = {
    userColumns: cols,
    userCount: users.length,
    users,
    tables,
    tiers,
    activation_key: sget('activation_key'),
    restaurant_name: sget('restaurant_name'),
    setup_complete: sget('setup_complete'),
    area_price_map: sget('area_price_map'),
    price_display_mode: sget('price_display_mode'),
  }
  fs.writeFileSync('scripts/_seed_users_out.json', JSON.stringify(out, null, 2))
  console.log('wrote scripts/_seed_users_out.json')
  db.close()
}).catch(e => { console.log('ERR', e); process.exit(1) })
