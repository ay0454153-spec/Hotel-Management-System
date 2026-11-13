// READ-ONLY: detail each duplicate row pair — inv link, refs, source, price
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  const ids = [1092,1094,1091,1093,702,929,66,928,1053,1054,770,969,671,855,1007,1009,1006,1008,1068,1070,1067,1069]
  const rows = all(`SELECT id, name, category, peg_size_ml, price, is_available, inventory_item_id, import_source, short_code
    FROM menu_items WHERE id IN (${ids.join(',')}) ORDER BY name, id`)
  for (const r of rows) {
    const refs = ['order_items','bill_items','kot_items','bar_order_items'].reduce((s,t)=>{try{return s+all(`SELECT COUNT(*) n FROM ${t} WHERE menu_item_id=?`,[r.id])[0].n}catch{return s}},0)
    const inv = r.inventory_item_id ? all(`SELECT name FROM inventory_items WHERE id=?`,[r.inventory_item_id])[0] : null
    console.log(`${r.id} | ${r.name} | ${r.category} | peg=${r.peg_size_ml} | ₹${r.price} | avail=${r.is_available} | src=${r.import_source} | invId=${r.inventory_item_id}:${inv?inv.name:'MISSING'} | refs=${refs}`)
  }
  db.close()
}).catch(e => console.log('ERR', e.message))
