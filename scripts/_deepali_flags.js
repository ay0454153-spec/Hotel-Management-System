// READ-ONLY: detail the 3 audit flags — fk violations, dup names, avail-no-inv
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }

  // fk violations grouped
  const fks = all(`PRAGMA foreign_key_check`)
  const by = {}
  fks.forEach(f => { const k = `${f.table}.${f.fkid}`; by[k] = (by[k] || 0) + 1 })
  console.log('FK violations by table:', JSON.stringify(by))
  console.log('sample:', JSON.stringify(fks.slice(0, 5)))

  // dup names
  const dups = all(`SELECT name, GROUP_CONCAT(id || ':' || peg_size_ml || ':' || is_available) rows, COUNT(*) c
    FROM menu_items GROUP BY name HAVING c>1 ORDER BY c DESC`)
  console.log('DUP NAMES:', JSON.stringify(dups, null, 1))

  // avail no-inv by category
  const noinv = all(`SELECT category, COUNT(*) n FROM menu_items
    WHERE is_available=1 AND inventory_item_id IS NULL GROUP BY category`)
  console.log('AVAIL-NO-INV by cat:', JSON.stringify(noinv))
  const noinvLiq = all(`SELECT name, peg_size_ml FROM menu_items WHERE is_available=1 AND inventory_item_id IS NULL
    AND category IN ('Whisky','Rum','Vodka','Gin','Brandy','Beer','Wine','Breezer','Liquor') LIMIT 30`)
  console.log('liquor no-inv sample:', JSON.stringify(noinvLiq))
  db.close()
}).catch(e => console.log('ERR', e.message))
