// READ-ONLY: hotel-deepali client DB state snapshot.
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')

initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  const g = k => (all('SELECT value FROM settings WHERE key=?', [k])[0] || {}).value
  const out = {
    schema: all('SELECT MAX(version) v FROM schema_version')[0].v,
    users: all('SELECT COUNT(*) n FROM users')[0].n,
    restaurant: g('restaurant_name'),
    tiers: all('SELECT DISTINCT tier FROM menu_item_prices ORDER BY tier').map(t => t.tier),
    menu: all('SELECT COUNT(*) n FROM menu_items')[0].n,
    tables: all('SELECT COUNT(*) n FROM tables')[0].n,
    activation: g('activation_key') ? 'set' : 'empty',
  }
  fs.writeFileSync('scripts/_deepali_state.json', JSON.stringify(out, null, 1))
  console.log('ok')
  db.close()
}).catch(e => { console.log('ERR', e.message); process.exit(1) })
