// READ-ONLY compact audit: pour-source correctness for spirit pegs
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }

  console.log('== INV COLUMNS ==')
  console.log(all('PRAGMA table_info(inventory_items)').map(c => c.name).join(','))

  console.log('== ALL SEASON INVENTORY ROWS ==')
  console.log(JSON.stringify(all("SELECT id,name,bottle_size_ml,current_stock FROM inventory_items WHERE name LIKE '%eason%'")))

  console.log('== MENU TOTALS ==')
  console.log(JSON.stringify(all('SELECT COUNT(*) total, SUM(is_available) avail FROM menu_items')))

  // For every peg row, is its source bottle SMALLER than 750ml? group counts by source size
  console.log('== PEG ROWS BY SOURCE BOTTLE SIZE ==')
  console.log(JSON.stringify(all(
    "SELECT i.bottle_size_ml src, COUNT(*) pegs FROM menu_items m JOIN inventory_items i ON i.id=m.inventory_item_id " +
    "WHERE m.peg_size_ml IS NOT NULL AND m.is_available=1 GROUP BY i.bottle_size_ml ORDER BY i.bottle_size_ml")))

  // For each brand family: what bottle sizes exist in inventory vs what the pegs link to
  console.log('== BRANDS WHERE PEGS LINK TO BOTTLE <=375ml (count by inventory item) ==')
  console.log(JSON.stringify(all(
    "SELECT i.id inv_id, i.name inv_name, i.bottle_size_ml, i.current_stock, COUNT(*) peg_rows, " +
    "SUM(CASE WHEN m.peg_size_ml = i.bottle_size_ml THEN 1 ELSE 0 END) self_size_rows " +
    "FROM menu_items m JOIN inventory_items i ON i.id=m.inventory_item_id " +
    "WHERE m.peg_size_ml IS NOT NULL AND m.is_available=1 AND i.bottle_size_ml <= 375 " +
    "GROUP BY i.id ORDER BY i.bottle_size_ml, i.name LIMIT 60"), null, 1))

  console.log('== COUNT: pegs on <=375 bottles vs >375 bottles ==')
  console.log(JSON.stringify(all(
    "SELECT CASE WHEN i.bottle_size_ml <= 375 THEN 'small(<=375)' ELSE 'big(>375)' END grp, COUNT(*) n " +
    "FROM menu_items m JOIN inventory_items i ON i.id=m.inventory_item_id " +
    "WHERE m.peg_size_ml IS NOT NULL AND m.is_available=1 GROUP BY grp")))

  console.log('== COUNT: peg rows where peg_size == bottle_size (self-drain rows) ==')
  console.log(JSON.stringify(all(
    "SELECT COUNT(*) n FROM menu_items m JOIN inventory_items i ON i.id=m.inventory_item_id " +
    "WHERE m.peg_size_ml IS NOT NULL AND m.is_available=1 AND m.peg_size_ml = i.bottle_size_ml")))

  // Do brands with small-bottle pegs ALSO have a bigger bottle in inventory (better source)?
  console.log('== BRANDS WITH PEGS ON SMALL BOTTLE BUT A >=750ml BOTTLE EXISTS ==')
  const small = all(
    "SELECT DISTINCT i.id, i.name FROM menu_items m JOIN inventory_items i ON i.id=m.inventory_item_id " +
    "WHERE m.peg_size_ml IS NOT NULL AND m.is_available=1 AND i.bottle_size_ml <= 375 AND i.bottle_size_ml >= 100")
  const out = []
  for (const s of small) {
    const fam = s.name.replace(/\(?\d+(?:\.\d+)?\s*ml\)?/gi, '').replace(/[^a-z0-9 ]/gi, ' ').replace(/\s+/g, ' ').trim()
    const first3 = fam.split(' ').slice(0, 3).join(' ')
    const big = all(
      "SELECT id, name, bottle_size_ml, current_stock FROM inventory_items WHERE bottle_size_ml >= 700 AND name LIKE ?",
      [`%${fam.split(' ')[0]}%`])
    if (big.length) out.push({ small_bottle: s.name, big_options: big })
  }
  console.log(JSON.stringify(out, null, 1))
  db.close()
}).catch(e => console.log('ERR', e.message))
