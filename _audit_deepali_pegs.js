// Audit hotel-deepali DB: what peg/bottle menu rows actually exist.
// menu_items.peg_size_ml = pour size (NULL = sealed bottle row).
// inventory_items.bottle_size_ml = source bottle size for the SKU.
const path = require('path')
const initSqlJs = require('sql.js')
const fs = require('fs')

async function main() {
  const SQL = await initSqlJs()
  const file = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
  const db = new SQL.Database(fs.readFileSync(file))
  const all = (sql, p = []) => { const st = db.prepare(sql); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }

  console.log('=== DISTINCT peg_size_ml on liquor menu rows ===')
  for (const r of all(`
    SELECT mi.peg_size_ml, COUNT(*) n,
           SUM(mi.is_available) avail,
           SUM(CASE WHEN mi.inventory_item_id IS NULL THEN 1 ELSE 0 END) unlinked
    FROM menu_items mi
    LEFT JOIN categories c ON mi.category_id = c.id
    LEFT JOIN inventory_items ii ON mi.inventory_item_id = ii.id
    WHERE COALESCE(ii.is_liquor, 0) = 1 OR c.name IN ('Whisky','Rum','Vodka','Gin','Brandy','Beer','Wine','Liquor','IMFL','Scotch','Tequila','Breezer')
    GROUP BY mi.peg_size_ml ORDER BY mi.peg_size_ml IS NULL, mi.peg_size_ml`)) {
    console.log(`  peg_size_ml=${r.peg_size_ml ?? 'NULL (sealed)'}  rows=${r.n}  available=${r.avail}  unlinked=${r.unlinked}`)
  }

  console.log('\n=== Pour rows with ml > 180 (bottle-sized "pegs") ===')
  for (const r of all(`
    SELECT mi.id, mi.name, mi.peg_size_ml, mi.price, mi.is_available,
           ii.name inv, ii.bottle_size_ml, ii.counter_stock
    FROM menu_items mi LEFT JOIN inventory_items ii ON mi.inventory_item_id = ii.id
    WHERE mi.peg_size_ml > 180 ORDER BY ii.name, mi.peg_size_ml`)) {
    console.log(`  ${r.name}  peg=${r.peg_size_ml}  ₹${r.price}  avail=${r.is_available}  src=${r.inv} (${r.bottle_size_ml}ml, counter ${r.counter_stock})`)
  }

  console.log('\n=== Sealed bottle rows (peg_size_ml NULL) ===')
  for (const r of all(`
    SELECT mi.id, mi.name, mi.price, mi.is_available,
           ii.name inv, ii.bottle_size_ml, ii.counter_stock
    FROM menu_items mi LEFT JOIN inventory_items ii ON mi.inventory_item_id = ii.id
    WHERE mi.peg_size_ml IS NULL
      AND (ii.is_liquor = 1 OR mi.name LIKE '%750%' OR mi.name LIKE '%650%' OR mi.name LIKE '%330%')
    ORDER BY ii.name`)) {
    console.log(`  ${r.name}  ₹${r.price}  avail=${r.is_available}  src=${r.inv} (${r.bottle_size_ml}ml, counter ${r.counter_stock})`)
  }

  console.log('\n=== Inventory SKUs by bottle size ===')
  for (const r of all(`
    SELECT ii.bottle_size_ml, COUNT(*) n,
           GROUP_CONCAT(ii.name, ' | ') names
    FROM inventory_items ii WHERE ii.is_liquor = 1
    GROUP BY ii.bottle_size_ml ORDER BY ii.bottle_size_ml`)) {
    console.log(`  ${r.bottle_size_ml}ml x${r.n}:  ${r.names}`)
  }

  console.log('\n=== Unlinked liquor-flavoured rows (no inventory_item_id) ===')
  for (const r of all(`
    SELECT mi.id, mi.name, mi.peg_size_ml, mi.price, c.name cat
    FROM menu_items mi LEFT JOIN categories c ON mi.category_id = c.id
    WHERE mi.inventory_item_id IS NULL AND c.name IN ('Whisky','Rum','Vodka','Gin','Brandy','Beer','Wine','Liquor','IMFL','Scotch','Tequila','Breezer')
    ORDER BY c.name, mi.name`)) {
    console.log(`  [${r.cat}] ${r.name}  peg=${r.peg_size_ml ?? 'NULL'}  ₹${r.price}`)
  }
  db.close()
}
main().catch(e => { console.error(e); process.exit(1) })
