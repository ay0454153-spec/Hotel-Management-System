// READ-ONLY: All Season menu pegs -> which inventory bottle they pour from
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  console.log('== MENU ITEMS (All Season) ==')
  console.log(JSON.stringify(all(
    "SELECT m.id, m.name, m.price, m.peg_size_ml, m.is_available, m.inventory_item_id, i.name inv_name, i.bottle_size_ml, i.current_stock, c.name cat " +
    "FROM menu_items m LEFT JOIN inventory_items i ON i.id=m.inventory_item_id LEFT JOIN categories c ON c.id=m.category_id " +
    "WHERE m.name LIKE '%ll %eason%' ORDER BY m.peg_size_ml"), null, 1))
  console.log('== INVENTORY (All Season bottles) ==')
  try {
    console.log(JSON.stringify(all(
      "SELECT id, name, bottle_size_ml, current_stock, unit FROM inventory_items WHERE name LIKE '%ll %eason%'"), null, 1))
  } catch (e) { console.log('inv err', e.message, JSON.stringify(all('PRAGMA table_info(inventory_items)').map(c => c.name))) }
  console.log('== TOTALS ==')
  console.log(JSON.stringify(all('SELECT COUNT(*) total, SUM(is_available) avail FROM menu_items')))
  console.log(JSON.stringify(all('SELECT c.name, COUNT(*) n FROM menu_items m JOIN categories c ON c.id=m.category_id WHERE m.is_available=1 GROUP BY c.name ORDER BY n DESC')))
  // Same check across ALL spirit pegs: how many peg rows pour from a bottle SMALLER than ~375ml or equal to their own peg ml
  console.log('== ALL PEGS: pour-source bottle size distribution ==')
  console.log(JSON.stringify(all(
    "SELECT i.bottle_size_ml src_bottle_ml, COUNT(*) peg_rows FROM menu_items m JOIN inventory_items i ON i.id=m.inventory_item_id " +
    "WHERE m.peg_size_ml IS NOT NULL AND m.is_available=1 GROUP BY i.bottle_size_ml ORDER BY i.bottle_size_ml"), null, 1))
  console.log('== PEGS LINKED TO SMALL BOTTLES (<=375ml) — suspicious ==')
  console.log(JSON.stringify(all(
    "SELECT m.id, m.name, m.peg_size_ml, i.name inv_name, i.bottle_size_ml, i.current_stock FROM menu_items m JOIN inventory_items i ON i.id=m.inventory_item_id " +
    "WHERE m.peg_size_ml IS NOT NULL AND m.is_available=1 AND i.bottle_size_ml <= 375 ORDER BY i.bottle_size_ml, m.name"), null, 1))
  console.log('== PEGS WITH NO INVENTORY LINK ==')
  console.log(JSON.stringify(all(
    "SELECT COUNT(*) n FROM menu_items WHERE peg_size_ml IS NOT NULL AND is_available=1 AND inventory_item_id IS NULL")))
  console.log('== SEALED ROWS (peg NULL) on small bottles ==')
  console.log(JSON.stringify(all(
    "SELECT COUNT(*) n FROM menu_items m JOIN inventory_items i ON i.id=m.inventory_item_id " +
    "WHERE m.peg_size_ml IS NULL AND m.is_available=1 AND i.bottle_size_ml <= 375")))
  db.close()
}).catch(e => console.log('ERR', e.message))
