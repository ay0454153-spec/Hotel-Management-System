const initSqlJs = require('sql.js')
const fs = require('fs')
const p = process.env.APPDATA + '/samindra/clients/hotel-veda/samindra.db'
initSqlJs({ locateFile: f => 'node_modules/sql.js/dist/' + f }).then(SQL => {
  const db = new SQL.Database(fs.readFileSync(p))
  const r = db.exec("SELECT floor_name, COUNT(*), group_concat(table_number, ', ') FROM tables GROUP BY floor_name ORDER BY floor_name")
  r[0].values.forEach(v => console.log(v[0] + ' (' + v[1] + '): ' + v[2]))
  const o = db.exec("SELECT floor_name, COUNT(*) FROM orders o JOIN tables t ON t.id=o.table_id WHERE o.status NOT IN ('paid','cancelled') GROUP BY floor_name")
  if (o[0]) { console.log('live orders:'); o[0].values.forEach(v => console.log('  ' + v[0] + ': ' + v[1])) }
  db.close()
})
