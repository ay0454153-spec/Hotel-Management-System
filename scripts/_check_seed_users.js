// READ-ONLY: what users/identity rows are baked into the seed DB?
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')

const SEED = path.join(process.cwd(), 'resources', 'seed', 'samindra.db')

initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(SEED))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  const tables = all(`SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE '%user%' OR name LIKE '%activation%' OR name LIKE '%license%')`)
  console.log('user-ish tables:', tables.map(t => t.name).join(', ') || 'none')
  try {
    for (const u of all(`SELECT * FROM users`)) console.log('USER:', JSON.stringify(u))
  } catch (e) { console.log('users table:', e.message) }
  for (const key of ['activation_key', 'restaurant_name', 'setup_complete', 'area_price_map', 'price_display_mode']) {
    try {
      const r = all(`SELECT value FROM settings WHERE key=?`, [key])[0]
      console.log(`settings.${key} = ${r ? r.value : '(missing)'}`)
    } catch (e) { console.log(`settings.${key}: ${e.message}`) }
  }
  db.close()
}).catch(e => { console.log('ERR', e); process.exit(1) })
