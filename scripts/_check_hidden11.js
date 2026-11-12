// READ-ONLY: availability + tier completeness of the 11 "missing" CSV items.
const fs = require('fs')
const path = require('path')
const os = require('os')
const initSqlJs = require('sql.js')

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')
const NAMES = [
  'Bacardi+cranberry', 'Breezer Blackberry Crush', 'Breezer Exotic Jamaican',
  'Breezer Tangy Cranberry', 'Breezer Zesty Orange', 'Breezer Blueberry 275',
  'Kf Kingfisher Ultra Max 650', 'Budweiser Premium 500', 'Corona 330',
  'Mw Kinley 500', 'Mw Water. 500',
]

initSqlJs().then(SQL => {
  const tmp = path.join(os.tmpdir(), 'sar-h11-' + Date.now() + '.db')
  fs.copyFileSync(DB, tmp)
  const db = new SQL.Database(fs.readFileSync(tmp))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }

  for (const n of NAMES) {
    const rows = all(`SELECT m.id, m.name, m.price, m.is_available, m.category_id, m.inventory_item_id,
        (SELECT GROUP_CONCAT(tier||'='||price,';') FROM menu_item_prices p WHERE p.menu_item_id=m.id) tiers
      FROM menu_items m WHERE m.name = ?`, [n])
    if (!rows.length) { console.log(`NOT FOUND: ${n}`); continue }
    for (const r of rows) {
      const inv = r.inventory_item_id
        ? all(`SELECT name, current_stock, unit FROM inventory_items WHERE id=?`, [r.inventory_item_id])[0]
        : null
      console.log(`[${r.id}] ${r.name} avail=${r.is_available} cat=${r.category_id} inv=${r.inventory_item_id}${inv ? ` (${inv.name} stock=${inv.current_stock} ${inv.unit})` : ''}`)
      console.log(`    tiers: ${r.tiers || 'NONE'}`)
    }
  }

  // any other available rows for same inventory SKUs? and count of hidden menu rows
  const hidden = all(`SELECT COUNT(*) n FROM menu_items WHERE is_available=0`)[0].n
  console.log(`\ntotal hidden menu_items: ${hidden}`)
  db.close(); fs.unlinkSync(tmp)
}).catch(e => { console.log('ERR', e); process.exit(1) })
