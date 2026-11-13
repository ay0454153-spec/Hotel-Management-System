// READ-ONLY: menu_items columns + one full peg row + bottle row for INSERT conventions.
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  console.log('COLS:', all(`PRAGMA table_info(menu_items)`).map(c => `${c.name}${c.pk ? '(pk)' : ''}`).join(','))
  console.log('PEG ROW:', JSON.stringify(all(`SELECT * FROM menu_items WHERE peg_size_ml=60 AND is_available=1 LIMIT 1`)[0]))
  console.log('BOTTLE ROW:', JSON.stringify(all(`SELECT * FROM menu_items WHERE peg_size_ml>=180 AND is_available=1 LIMIT 1`)[0]))
  db.close()
}).catch(e => console.log('ERR', e.message))
