// READ-ONLY precheck for category reconcile
const fs = require('fs')
const path = require('path')
const XLSX = require('xlsx')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }

  console.log('== OC / Officers menu items & links ==')
  all(`SELECT m.id,m.name,m.category_id,c.name cat,m.inventory_item_id,i.name inv,i.category invcat
       FROM menu_items m LEFT JOIN categories c ON c.id=m.category_id LEFT JOIN inventory_items i ON i.id=m.inventory_item_id
       WHERE m.name LIKE '%OC %' OR m.name LIKE '%officer%' OR m.name LIKE '%King Steven%'`).forEach(r => console.log(JSON.stringify(r)))

  console.log('\n== Whisky-cat SKUs matching officers/king steven ==')
  all(`SELECT id,name,bottle_size_ml,current_stock,scm_item_code FROM inventory_items
       WHERE is_liquor=1 AND (name LIKE '%fficer%hoice%' OR name LIKE '%ing %teven%')`).forEach(r => console.log(JSON.stringify(r)))

  console.log('\n== Beer-cat (24) menu items with NULL inventory link ==')
  all(`SELECT m.id,m.name,m.peg_size_ml FROM menu_items m WHERE m.category_id=24 AND m.inventory_item_id IS NULL`).forEach(r => console.log(JSON.stringify(r)))

  console.log('\n== Liquor-cat (3) menu items with NULL inventory link (cannot auto-map) ==')
  all(`SELECT m.id,m.name,m.peg_size_ml FROM menu_items m WHERE m.category_id=3 AND m.inventory_item_id IS NULL`).forEach(r => console.log(JSON.stringify(r)))

  console.log('\n== Unlinked liquor SKUs — full detail ==')
  all(`SELECT i.id,i.name,i.category,i.bottle_size_ml,i.current_stock,i.mrp,i.scm_item_code,i.barcode
       FROM inventory_items i WHERE i.is_liquor=1
         AND NOT EXISTS(SELECT 1 FROM menu_items m WHERE m.inventory_item_id=i.id)`).forEach(r => console.log(JSON.stringify(r)))

  console.log('\n== SCM file rows for the unlinked (price source) ==')
  const wb = XLSX.readFile('C:\\Users\\sachR\\Downloads\\Dipali_Hotel_Menu_Master_SCM_Checked.xlsx')
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' })
  const targets = /Godfather|DING DONG|DYNAMITE|GO APPLE|Royal Challenge/i
  rows.filter(r => targets.test(String(r['Brand Name (दीपाली होटल)']))).forEach(r =>
    console.log(JSON.stringify({ brand: r['Brand Name (दीपाली होटल)'], scm: r['HSN / SCM Code'], size: r['Size'], menu: r['Menu Name'], mrp: r['MRP (₹)'], sell: r['Selling Price (₹)'], cat: r['Category'] })))

  console.log('\n== menu_items columns (for insert shape) ==')
  console.log(JSON.stringify(all('PRAGMA table_info(menu_items)').map(c => c.name)))

  console.log('\n== sample existing Beer-cat menu row (shape reference) ==')
  console.log(JSON.stringify(all(`SELECT * FROM menu_items WHERE category_id=24 LIMIT 2`), null, 1))

  db.close()
}).catch(e => { console.log('ERR', e.message); process.exit(1) })
