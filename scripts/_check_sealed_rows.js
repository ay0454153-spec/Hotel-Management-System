// Check why 0/148 master Menu Names matched a sealed menu row.
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const q = s => db.exec(s)[0]?.values || []
  console.log('sealed rows (peg NULL):', q('SELECT COUNT(*) FROM menu_items WHERE peg_size_ml IS NULL'))
  console.log('sealed WITH inv link :', q('SELECT COUNT(*) FROM menu_items WHERE peg_size_ml IS NULL AND inventory_item_id IS NOT NULL'))
  console.log('-- sample sealed names --')
  q("SELECT id,name,price,inventory_item_id FROM menu_items WHERE peg_size_ml IS NULL ORDER BY name LIMIT 25")
    .forEach(r => console.log(`  #${r[0]} "${r[1]}" Rs${r[2]} inv=${r[3]}`))
  console.log('-- rows like classic/absolut/goa (any) --')
  q("SELECT id,name,peg_size_ml,inventory_item_id FROM menu_items WHERE LOWER(name) LIKE '%classic gold%' OR LOWER(name) LIKE '%absolut vodka%' OR LOWER(name) LIKE '%goa gin%' ORDER BY name LIMIT 15")
    .forEach(r => console.log(`  #${r[0]} "${r[1]}" peg=${r[2]} inv=${r[3]}`))
  db.close()
})
