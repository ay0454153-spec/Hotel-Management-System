// READ-ONLY: inspect ambiguous-match menu rows (dup peg rows).
const fs = require('fs')
const path = require('path')
const os = require('os')
const initSqlJs = require('sql.js')

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')

initSqlJs().then(SQL => {
  const tmp = path.join(os.tmpdir(), 'sar-amb-' + Date.now() + '.db')
  fs.copyFileSync(DB, tmp)
  const db = new SQL.Database(fs.readFileSync(tmp))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }

  const rows = all(`SELECT m.id, m.name, m.price, m.peg_size_ml, m.is_available, m.inventory_item_id,
      (SELECT GROUP_CONCAT(tier||'='||price,';') FROM menu_item_prices p WHERE p.menu_item_id=m.id) tiers
    FROM menu_items m WHERE m.id IN (204,419,793,794) OR m.name LIKE 'Barrel 24%' OR m.name LIKE 'Rc%'`)
  for (const r of rows) {
    console.log(`[${r.id}] ${r.name} | price=${r.price} peg=${r.peg_size_ml} avail=${r.is_available} inv=${r.inventory_item_id}`)
    console.log(`      tiers: ${r.tiers || 'NONE'}`)
  }
  db.close(); fs.unlinkSync(tmp)
}).catch(e => { console.log('ERR', e); process.exit(1) })
