const fs = require('fs')
const path = require('path')
const os = require('os')
const initSqlJs = require('sql.js')
const tmp = path.join(os.tmpdir(), 'sar-' + Date.now() + '.db')
fs.copyFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db'), tmp)
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(tmp))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  const rows = all(`SELECT m.id, m.name, m.price, m.peg_size_ml, m.is_available,
    (SELECT GROUP_CONCAT(tier || '=' || price, ';') FROM menu_item_prices p WHERE p.menu_item_id = m.id) tiers
    FROM menu_items m WHERE lower(m.name) LIKE '%rc%' OR lower(m.name) LIKE '%royal%' OR lower(m.name) LIKE '%challenge%' ORDER BY m.id`)
  for (const r of rows) console.log(r.id, '|', r.name, '| peg:', r.peg_size_ml, '| avail:', r.is_available, '| base:', r.price, '| tiers:', r.tiers)
  db.close(); fs.unlinkSync(tmp)
}).catch(e => console.log('ERR', e))
