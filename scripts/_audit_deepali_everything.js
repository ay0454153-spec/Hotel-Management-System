// READ-ONLY: full-table audit of deepali DB — what history/stock/leftovers exist
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }

  const tables = all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map(t => t.name)
  console.log('TABLES:', tables.length, '\n')
  const DATE_COLS = ['created_at', 'date', 'paid_at', 'order_date', 'bill_date', 'sale_date', 'updated_at', 'shift_date', 'entry_date']
  for (const t of tables) {
    const cols = all(`PRAGMA table_info(${t})`).map(c => c.name)
    const n = all(`SELECT COUNT(*) n FROM ${t}`)[0].n
    let extra = ''
    const dcol = DATE_COLS.find(d => cols.includes(d))
    if (n > 0 && dcol) {
      const r = all(`SELECT MIN(${dcol}) mn, MAX(${dcol}) mx FROM ${t}`)[0]
      extra = `  ${dcol}: ${r.mn} .. ${r.mx}`
    }
    console.log(`${t.padEnd(32)} ${String(n).padStart(7)}${extra}`)
  }

  console.log('\n== current_stock != 0 (all inventory) ==')
  all(`SELECT i.category, i.name, i.bottle_size_ml, i.current_stock, i.mrp, i.is_liquor
       FROM inventory_items i WHERE i.current_stock IS NOT NULL AND i.current_stock != 0
       ORDER BY i.is_liquor DESC, i.category, i.name`)
    .forEach(r => console.log(`  ${r.category.padEnd(15)} ${String(r.name).slice(0, 55).padEnd(56)} ${String(r.bottle_size_ml || '').padEnd(6)} stock=${r.current_stock}  mrp=${r.mrp ?? '-'}`))

  console.log('\n== store_stock / counter_stock if present ==')
  for (const t of ['store_stock', 'counter_stock']) {
    if (tables.includes(t)) {
      const cols = all(`PRAGMA table_info(${t})`).map(c => c.name).join(',')
      console.log(`-- ${t} cols: ${cols}`)
      all(`SELECT * FROM ${t} LIMIT 5`).forEach(r => console.log('  ', JSON.stringify(r)))
      const n = all(`SELECT COUNT(*) n FROM ${t} WHERE ${t === 'store_stock' ? 'qty' : 'qty'} != 0`)[0]?.n
      console.log(`   nonzero rows: ${n}`)
    } else console.log(`-- ${t}: (absent)`)
  }
  db.close()
}).catch(e => { console.log('ERR', e.message); process.exit(1) })
