// READ-ONLY: Manthan Red + Classic Gold rows — why no pegs?
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  all(`SELECT m.id, m.name, m.price, m.peg_size_ml, m.is_available, c.name cat
    FROM menu_items m LEFT JOIN categories c ON c.id=m.category_id
    WHERE m.name LIKE '%anthan%' OR m.name LIKE '%lassic Gold%'`).forEach(r => console.log(JSON.stringify(r)))
  db.close()
}).catch(e => console.log('ERR', e.message))
