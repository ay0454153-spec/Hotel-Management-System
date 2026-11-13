// READ-ONLY compact: peg pour-source summary
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  console.log('ALLSEASON_INV', JSON.stringify(all("SELECT id,name,bottle_size_ml,current_stock FROM inventory_items WHERE name LIKE '%eason%'")))
  console.log('MENU', JSON.stringify(all('SELECT COUNT(*) total, SUM(is_available) avail FROM menu_items')))
  console.log('PEG_BY_SRC', JSON.stringify(all(
    "SELECT i.bottle_size_ml src, COUNT(*) pegs FROM menu_items m JOIN inventory_items i ON i.id=m.inventory_item_id WHERE m.peg_size_ml IS NOT NULL AND m.is_available=1 GROUP BY i.bottle_size_ml ORDER BY i.bottle_size_ml")))
  console.log('SPLIT', JSON.stringify(all(
    "SELECT CASE WHEN i.bottle_size_ml<=375 THEN 'small' ELSE 'big' END g, COUNT(*) n FROM menu_items m JOIN inventory_items i ON i.id=m.inventory_item_id WHERE m.peg_size_ml IS NOT NULL AND m.is_available=1 GROUP BY g")))
  console.log('SELF', JSON.stringify(all(
    "SELECT COUNT(*) n FROM menu_items m JOIN inventory_items i ON i.id=m.inventory_item_id WHERE m.peg_size_ml IS NOT NULL AND m.is_available=1 AND m.peg_size_ml=i.bottle_size_ml")))
  console.log('SMALL_PEG_ROWS', JSON.stringify(all(
    "SELECT COUNT(*) n, COUNT(DISTINCT m.inventory_item_id) bottles FROM menu_items m JOIN inventory_items i ON i.id=m.inventory_item_id WHERE m.peg_size_ml IS NOT NULL AND m.is_available=1 AND i.bottle_size_ml<=375 AND m.peg_size_ml<i.bottle_size_ml")))
  // 30/60/90-type pegs (pour sizes) linked to bottles smaller than 750
  console.log('POUR_PEGS_ON_SMALL', JSON.stringify(all(
    "SELECT COUNT(*) n FROM menu_items m JOIN inventory_items i ON i.id=m.inventory_item_id WHERE m.peg_size_ml IN (30,45,60,90) AND m.is_available=1 AND i.bottle_size_ml<750")))
  console.log('POUR_PEGS_ON_750', JSON.stringify(all(
    "SELECT COUNT(*) n FROM menu_items m JOIN inventory_items i ON i.id=m.inventory_item_id WHERE m.peg_size_ml IN (30,45,60,90) AND m.is_available=1 AND i.bottle_size_ml>=700")))
  // how many DISTINCT small bottles carry pour-pegs, and do those brands have a >=700ml bottle in inv
  const smalls = all(
    "SELECT DISTINCT i.id, i.name, i.bottle_size_ml FROM menu_items m JOIN inventory_items i ON i.id=m.inventory_item_id WHERE m.peg_size_ml IN (30,45,60,90) AND m.is_available=1 AND i.bottle_size_ml<750")
  console.log('SMALL_BOTTLES_WITH_PEGS', smalls.length)
  let hasBig = 0, noBig = []
  for (const s of smalls) {
    const tok = s.name.split(' ')[0]
    const big = all("SELECT COUNT(*) n FROM inventory_items WHERE bottle_size_ml>=700 AND UPPER(name) LIKE ?", [`%${tok.toUpperCase()}%`])
    if (big[0].n > 0) hasBig++; else noBig.push(s.name)
  }
  console.log('SMALL_WITH_BIG_ALT', hasBig)
  console.log('SMALL_NO_BIG', JSON.stringify(noBig))
  // bottle rows (sealed sale rows) linked where peg==bottle size on small bottles = the quarters themselves
  console.log('QUARTER_ROWS', JSON.stringify(all(
    "SELECT COUNT(*) n FROM menu_items m JOIN inventory_items i ON i.id=m.inventory_item_id WHERE m.peg_size_ml IS NOT NULL AND m.is_available=1 AND m.peg_size_ml=i.bottle_size_ml AND i.bottle_size_ml BETWEEN 150 AND 375")))
  db.close()
}).catch(e => console.log('ERR', e.message))
