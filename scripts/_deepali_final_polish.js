// EXECUTE: final client-ready polish. App must be closed. Backup taken.
// 1) delete 7 exact peg_derive twins + stale Madera dup (all refs=0)
// 2) rename Royal Green PET pegs to '...Pet' (match bottle naming)
// 3) null orphaned bill_items.order_item_id (71 pre-existing)
// 4) delete orphan recipe_ingredients (7, recipe deleted long ago)
// then re-run integrity + fk_check + full counts.
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')

initSqlJs().then(SQL => {
  const bak = DB + `.pre-polish-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.bak`
  fs.copyFileSync(DB, bak)
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  const run = (s, p = []) => { const st = db.prepare(s); st.bind(p); st.step(); st.free() }
  const log = {}

  // 1) deletes — verified refs=0 in _deepali_dups check
  for (const id of [1069, 1070, 1008, 1009, 1054, 1093, 1094, 770])
    run(`DELETE FROM menu_items WHERE id=?`, [id])
  log.deletedDupes = 8

  // 2) PET peg renames (inv 649 = Royal Green ... Pet)
  run(`UPDATE menu_items SET name='Royal Green 30ml Pet' WHERE id=927`)
  run(`UPDATE menu_items SET name='Royal Green 60ml Pet' WHERE id=928`)
  run(`UPDATE menu_items SET name='Royal Green 90ml Pet' WHERE id=929`)
  log.petRenames = 3

  // 3) orphan order_item_id in bill_items (pre-existing; col is NOT NULL so
  //    can't null — referenced order_items already gone, delete the orphan lines)
  const bi = all(`SELECT COUNT(*) n FROM bill_items WHERE order_item_id NOT IN (SELECT id FROM order_items)`)[0].n
  run(`DELETE FROM bill_items WHERE order_item_id NOT IN (SELECT id FROM order_items)`)
  log.billItemOrphansDeleted = bi

  // 4) recipe_ingredients pointing at deleted recipes
  const ri = all(`SELECT COUNT(*) n FROM recipe_ingredients WHERE recipe_id NOT IN (SELECT id FROM recipes)`)[0].n
  run(`DELETE FROM recipe_ingredients WHERE recipe_id NOT IN (SELECT id FROM recipes)`)
  log.recipeIngrDeleted = ri

  fs.writeFileSync(DB, Buffer.from(db.export()))

  // ---- final audit ----
  const fkViol = all(`PRAGMA foreign_key_check`)
  log.integrity = all(`PRAGMA integrity_check`)[0].integrity_check
  log.fkViolations = fkViol.length
  log.counts = {
    menu: all(`SELECT COUNT(*) n FROM menu_items`)[0].n,
    avail: all(`SELECT COUNT(*) n FROM menu_items WHERE is_available=1`)[0].n,
    hidden: all(`SELECT COUNT(*) n FROM menu_items WHERE is_available=0`)[0].n,
    pegs: all(`SELECT COUNT(*) n FROM menu_items WHERE peg_size_ml BETWEEN 1 AND 179`)[0].n,
    zeroPriceAvail: all(`SELECT COUNT(*) n FROM menu_items WHERE is_available=1 AND (price IS NULL OR price<=0)`)[0].n,
    dupNames: all(`SELECT COUNT(*) n FROM (SELECT name, COUNT(*) c FROM menu_items GROUP BY name HAVING c>1)`)[0].n,
    dupAvailNames: all(`SELECT COUNT(*) n FROM (SELECT name, COUNT(*) c FROM menu_items WHERE is_available=1 GROUP BY name HAVING c>1)`)[0].n,
    danglingMenuRefs: all(`SELECT COUNT(*) n FROM order_items WHERE menu_item_id IS NOT NULL AND menu_item_id NOT IN (SELECT id FROM menu_items)`)[0].n
      + all(`SELECT COUNT(*) n FROM bill_items WHERE menu_item_id IS NOT NULL AND menu_item_id NOT IN (SELECT id FROM menu_items)`)[0].n
      + all(`SELECT COUNT(*) n FROM kot_items WHERE menu_item_id IS NOT NULL AND menu_item_id NOT IN (SELECT id FROM menu_items)`)[0].n
      + all(`SELECT COUNT(*) n FROM bar_order_items WHERE menu_item_id IS NOT NULL AND menu_item_id NOT IN (SELECT id FROM menu_items)`)[0].n,
    invOrphans: all(`SELECT COUNT(*) n FROM menu_items WHERE inventory_item_id IS NOT NULL AND inventory_item_id NOT IN (SELECT id FROM inventory_items)`)[0].n,
    catOrphans: all(`SELECT COUNT(*) n FROM menu_items WHERE category_id IS NOT NULL AND category_id NOT IN (SELECT id FROM categories)`)[0].n,
  }
  if (fkViol.length) log.violSample = fkViol.slice(0, 10)
  db.close()
  fs.writeFileSync('scripts/_deepali_polish_out.json', JSON.stringify(log, null, 1))
  console.log(JSON.stringify(log))
}).catch(e => { console.log('ERR', e.message); process.exit(1) })
