// EXECUTE: null out orphaned menu_item_id refs (FK-intended state post-delete)
// + full DB integrity audit. App must be closed. Backup taken.
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')

initSqlJs().then(SQL => {
  const bak = DB + `.pre-cleanrefs-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.bak`
  fs.copyFileSync(DB, bak)
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  const run = (s, p = []) => { const st = db.prepare(s); st.bind(p); st.step(); st.free() }
  const out = { nulled: {} }

  // tables holding menu_item_id — null dangling refs (order_items/bill_items
  // declare ON DELETE SET NULL; others had no FK but same rule applies)
  for (const t of ['order_items', 'bill_items', 'kot_items', 'bar_order_items',
    'recipes', 'menu_item_prices', 'price_change_audit']) {
    try {
      const n = all(`SELECT COUNT(*) n FROM ${t} WHERE menu_item_id IS NOT NULL
        AND menu_item_id NOT IN (SELECT id FROM menu_items)`)[0].n
      if (n) { run(`UPDATE ${t} SET menu_item_id=NULL WHERE menu_item_id NOT IN (SELECT id FROM menu_items)`); out.nulled[t] = n }
    } catch (e) { /* col/table absent */ }
  }

  fs.writeFileSync(DB, Buffer.from(db.export()))

  // ---- integrity audit ----
  out.integrity = all(`PRAGMA integrity_check`)[0]
  out.fkCheck = all(`PRAGMA foreign_key_check`)
  out.integrity.foreign_key_violations = out.fkCheck.length
  out.counts = {
    menu: all(`SELECT COUNT(*) n FROM menu_items`)[0].n,
    avail: all(`SELECT COUNT(*) n FROM menu_items WHERE is_available=1`)[0].n,
    hidden: all(`SELECT COUNT(*) n FROM menu_items WHERE is_available=0`)[0].n,
    pegs: all(`SELECT COUNT(*) n FROM menu_items WHERE peg_size_ml BETWEEN 1 AND 179`)[0].n,
    zeroPriceAvail: all(`SELECT COUNT(*) n FROM menu_items WHERE is_available=1 AND (price IS NULL OR price<=0)`)[0].n,
    availNoInv: all(`SELECT COUNT(*) n FROM menu_items WHERE is_available=1 AND inventory_item_id IS NULL`)[0].n,
    dupNames: all(`SELECT COUNT(*) n FROM (SELECT name, COUNT(*) c FROM menu_items GROUP BY name HAVING c>1)`)[0].n,
    invOrphans: all(`SELECT COUNT(*) n FROM menu_items WHERE inventory_item_id IS NOT NULL AND inventory_item_id NOT IN (SELECT id FROM inventory_items)`)[0].n,
    catOrphans: all(`SELECT COUNT(*) n FROM menu_items WHERE category_id IS NOT NULL AND category_id NOT IN (SELECT id FROM categories)`)[0].n,
    danglingMenuRefs: all(`SELECT COUNT(*) n FROM order_items WHERE menu_item_id IS NOT NULL AND menu_item_id NOT IN (SELECT id FROM menu_items)`)[0].n
      + all(`SELECT COUNT(*) n FROM bill_items WHERE menu_item_id IS NOT NULL AND menu_item_id NOT IN (SELECT id FROM menu_items)`)[0].n,
    bills: all(`SELECT COUNT(*) n FROM bills`)[0].n,
    orders: all(`SELECT COUNT(*) n FROM orders`)[0].n,
  }
  db.close()
  fs.writeFileSync('scripts/_deepali_cleanrefs_out.json', JSON.stringify(out, null, 1))
  console.log(JSON.stringify(out.counts))
  console.log('integrity:', out.integrity.integrity_check || out.integrity, '| fk violations:', out.fkCheck.length, '| nulled:', JSON.stringify(out.nulled))
}).catch(e => { console.log('ERR', e.message); process.exit(1) })
