// READ-ONLY: verify prior menu/stock changes landed in hotel-deepali DB.
const fs = require('fs')
const path = require('path')
const os = require('os')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')

initSqlJs().then(SQL => {
  const tmp = path.join(os.tmpdir(), 'dpl-' + Date.now() + '.db')
  fs.copyFileSync(DB, tmp)
  const db = new SQL.Database(fs.readFileSync(tmp))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  const out = {}

  // categories + item counts
  out.categories = all(`SELECT c.name, COUNT(m.id) n,
      SUM(CASE WHEN m.is_available=1 THEN 1 ELSE 0 END) avail
    FROM categories c LEFT JOIN menu_items m ON m.category_id=c.id
    GROUP BY c.id ORDER BY c.sort_order`)

  // orphan/uncategorised
  out.noCategory = all(`SELECT COUNT(*) n FROM menu_items WHERE category_id IS NULL`)[0].n

  // menu items w/o inventory link + hidden count
  out.hidden = all(`SELECT COUNT(*) n FROM menu_items WHERE is_available=0`)[0].n
  out.noInventoryLink = all(`SELECT COUNT(*) n FROM menu_items WHERE inventory_item_id IS NULL`)[0].n

  // peg items present?
  out.pegRows = all(`SELECT COUNT(*) n, COUNT(DISTINCT peg_size_ml) sizes FROM menu_items WHERE peg_size_ml IS NOT NULL`)[0]

  // inventory items
  out.inventory = all(`SELECT COUNT(*) n FROM inventory_items`)[0].n
  out.invWithStock = all(`SELECT COUNT(*) n FROM inventory_items WHERE current_stock > 0 OR store_stock > 0 OR counter_stock > 0`)[0].n

  // short codes populated?
  try { out.shortCodes = all(`SELECT COUNT(*) n FROM menu_items WHERE short_code IS NOT NULL AND short_code!=''`)[0].n }
  catch (e) { out.shortCodes = 'col missing' }

  // misclassification spot-check: items named like liquor but in food cats, or vice-versa
  out.suspiciousLiquorInFood = all(`SELECT m.id, m.name, c.name cat FROM menu_items m
    JOIN categories c ON c.id=m.category_id
    WHERE c.name NOT LIKE '%iquor%' AND c.name NOT LIKE '%everage%' AND c.name NOT LIKE '%ar%'
      AND (m.name LIKE '%RC %' OR m.name LIKE '%Whisky%' OR m.name LIKE '%Rum%' OR m.name LIKE '%Vodka%'
        OR m.name LIKE '%McDowell%' OR m.name LIKE '%Signature%' OR m.name LIKE '%Blenders%'
        OR m.name LIKE '%Royal Stag%' OR m.name LIKE '%Old Monk%' OR m.name LIKE '%DSP%' OR m.name LIKE '%Delight%')
    LIMIT 15`)

  // sample of menu names to eyeball
  out.sample = all(`SELECT id, name, price, is_available, peg_size_ml FROM menu_items ORDER BY id LIMIT 12`)

  fs.writeFileSync('scripts/_deepali_menu_out.json', JSON.stringify(out, null, 1))
  console.log('ok')
  db.close(); fs.unlinkSync(tmp)
}).catch(e => { console.log('ERR', e.message); process.exit(1) })
