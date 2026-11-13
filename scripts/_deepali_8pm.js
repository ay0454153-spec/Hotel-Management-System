// READ-ONLY: inspect the anomalous '8pm' brand bucket + ratio stats.
const fs = require('fs')
const path = require('path')
const os = require('os')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')

initSqlJs().then(SQL => {
  const tmp = path.join(os.tmpdir(), 'dpl8pm-' + Date.now() + '.db')
  fs.copyFileSync(DB, tmp)
  const db = new SQL.Database(fs.readFileSync(tmp))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  all(`SELECT id, name, price, peg_size_ml, is_available FROM menu_items WHERE name LIKE '%8 PM%' OR name LIKE '%8PM%' ORDER BY name`)
    .forEach(r => console.log(r.id, '|', r.name, '|', r.price, '| peg=' + r.peg_size_ml, '| avail=' + r.is_available))
  db.close(); fs.unlinkSync(tmp)
})
