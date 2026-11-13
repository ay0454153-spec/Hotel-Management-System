// READ-ONLY: Hotel Deepali category audit — kitchen items + bar stock items
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  const show = (title, rows) => {
    console.log(`\n== ${title} ==`)
    if (!rows.length) return console.log('(none)')
    const cols = Object.keys(rows[0])
    const w = cols.map(c => Math.max(c.length, ...rows.map(r => String(r[c] == null ? '' : r[c]).length)))
    console.log(cols.map((c, i) => c.padEnd(w[i])).join('  '))
    console.log(w.map(x => '-'.repeat(x)).join('  '))
    rows.forEach(r => console.log(cols.map((c, i) => String(r[c] == null ? '' : r[c]).padEnd(w[i])).join('  ')))
  }

  show('DB IDENTITY', all("SELECT key, value FROM settings WHERE key IN ('restaurant_name','setup_complete','menu_seeded')"))
  show('TOTALS', all(`SELECT
    (SELECT COUNT(*) FROM categories) categories,
    (SELECT COUNT(*) FROM menu_items) menu_items,
    (SELECT COUNT(*) FROM menu_items WHERE is_available=1) menu_avail,
    (SELECT COUNT(*) FROM inventory_items) inventory_items,
    (SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1) liquor_skus,
    (SELECT COUNT(*) FROM inventory_items WHERE is_liquor=0) nonliquor_skus`))

  show('ALL CATEGORIES (raw table)', all(
    "SELECT id, name, item_type, COALESCE(sort_order,'') sort_order FROM categories ORDER BY item_type, id"))

  show('BAR STOCK — inventory_items is_liquor=1 per category', all(
    `SELECT COALESCE(c.id,'-') cat_id, i.category, COALESCE(c.item_type,'?') item_type,
            COUNT(i.id) skus,
            SUM(CASE WHEN i.current_stock>0 OR i.store_stock>0 OR i.counter_stock>0 THEN 1 ELSE 0 END) with_stock
     FROM inventory_items i LEFT JOIN categories c ON c.name=i.category
     WHERE i.is_liquor=1
     GROUP BY i.category ORDER BY skus DESC`))

  show('BAR CATEGORIES DEFINED BUT EMPTY (is_liquor=1 items = 0)', all(
    `SELECT c.id cat_id, c.name category, c.item_type
     FROM categories c
     WHERE c.item_type='bar'
       AND NOT EXISTS (SELECT 1 FROM inventory_items i WHERE i.category=c.name AND i.is_liquor=1)
     ORDER BY c.id`))

  show('KITCHEN — inventory_items is_liquor=0 per category', all(
    `SELECT COALESCE(c.id,'-') cat_id, COALESCE(i.category,'(NO CATEGORY)') category,
            COALESCE(c.item_type,'?') item_type, COUNT(i.id) skus
     FROM inventory_items i LEFT JOIN categories c ON c.name=i.category
     WHERE i.is_liquor=0
     GROUP BY i.category ORDER BY skus DESC`))

  show('MENU ITEMS per category — is_available split', all(
    `SELECT c.id cat_id, COALESCE(c.name,'(NO CATEGORY)') category, c.item_type,
            COUNT(m.id) total,
            SUM(CASE WHEN m.is_available=1 THEN 1 ELSE 0 END) avail,
            SUM(CASE WHEN m.is_available=0 THEN 1 ELSE 0 END) hidden,
            SUM(CASE WHEN m.peg_size_ml IS NOT NULL THEN 1 ELSE 0 END) pegs
     FROM menu_items m LEFT JOIN categories c ON c.id=m.category_id
     GROUP BY c.id ORDER BY total DESC`))

  show('KITCHEN MENU ITEMS per category (linked to kitchen-type or non-liquor)', all(
    `SELECT c.id cat_id, COALESCE(c.name,'(NO CATEGORY)') category,
            COUNT(m.id) total,
            SUM(m.is_available) avail
     FROM menu_items m LEFT JOIN categories c ON c.id=m.category_id
     LEFT JOIN inventory_items i ON i.id=m.inventory_item_id
     WHERE m.peg_size_ml IS NULL AND (i.id IS NULL OR i.is_liquor=0)
     GROUP BY c.id ORDER BY total DESC`))

  db.close()
}).catch(e => { console.log('ERR', e.message); process.exit(1) })
