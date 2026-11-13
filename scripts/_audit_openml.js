// Read-only audit: flag items whose open-bottle remainder can't exist
// (open ml >= bottle size) and show Sahyadri 2000's actual numbers.
const initSqlJs = require('sql.js')
const fs = require('fs')
const path = require('path')
const dbp = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')

initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(dbp))
  const all = (s, p = []) => { const r = db.exec(s, p); return r.length ? r[0].values : [] }
  const cols = (s, p = []) => { const r = db.exec(s, p); return r.length ? r[0].columns : [] }

  const q = `SELECT id, name, bottle_size_ml, counter_stock, store_stock, current_stock
             FROM inventory_items WHERE name LIKE '%Sahyadri%' OR name LIKE '%Smirnoff%'`
  console.log('--- Sahyadri / Smirnoff rows ---')
  console.log(cols(q).join(' | '))
  all(q).forEach(v => console.log(v.join(' | ')))

  const rows = all(`SELECT id, name, bottle_size_ml, counter_stock, store_stock, current_stock
                    FROM inventory_items WHERE bottle_size_ml > 0`)
  const flags = []
  for (const [id, name, size, c, s, t] of rows) {
    for (const [col, v] of [['counter', c], ['store', s], ['total', t]]) {
      const n = Number(v) || 0
      if (n <= 0) continue
      const open = Math.round((n - Math.floor(n + 1e-9)) * size)
      if (open >= size) flags.push(`${id} | ${name} | size=${size} | ${col}=${n} | open=${open}ml`)
    }
  }
  console.log('--- rows where open-ml rounds to a full bottle or more ---')
  console.log(flags.length ? flags.join('\n') : '(none)')
  db.close()
})
