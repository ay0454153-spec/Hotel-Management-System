const path = require('path')
const initSqlJs = require('sql.js')
const fs = require('fs')

const STRIP_SIZE = /\s*\(?\d+(?:\.\d+)?\s*ml\)?/gi
const cleanName = (s) => String(s || '').replace(STRIP_SIZE, ' ').replace(/\s+/g, ' ').trim()
const brandKey = (item) => cleanName(item.bottle_name || item.name).toLowerCase()

async function main() {
  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'samindra.db')))
  const q = (sql) => { const s = db.prepare(sql); const r = []; while (s.step()) r.push(s.getAsObject()); s.free(); return r }

  console.log('=== A. Liquor items whose cleaned brand key is EMPTY or <=2 chars ===')
  q(`SELECT mi.id, mi.name, mi.peg_size_ml, mi.price, mi.inventory_item_id, ii.name AS bottle_name, c.name AS cat
     FROM menu_items mi LEFT JOIN inventory_items ii ON mi.inventory_item_id = ii.id
     LEFT JOIN categories c ON mi.category_id = c.id
     WHERE mi.is_available = 1 AND ii.is_liquor = 1 ORDER BY mi.price`).forEach(r => {
    const key = brandKey(r)
    if (key.length <= 2) console.log(JSON.stringify({ ...r, KEY: key || '(empty)' }))
  })

  console.log('=== B. Items matching the blank-name tile prices (24/160/420/25/870) ===')
  q(`SELECT mi.id, mi.name, mi.peg_size_ml, mi.price, ii.name AS bottle_name, ii.is_liquor, c.name AS cat
     FROM menu_items mi LEFT JOIN inventory_items ii ON mi.inventory_item_id = ii.id
     LEFT JOIN categories c ON mi.category_id = c.id
     WHERE mi.is_available = 1 AND mi.price IN (24,160,420,25,870,400)
     ORDER BY mi.price`).forEach(r => console.log(JSON.stringify({ ...r, KEY: brandKey(r) })))

  console.log('=== C. Liquor items with NULL/empty names or names < 4 chars ===')
  q(`SELECT mi.id, mi.name, mi.price, ii.name AS bottle_name
     FROM menu_items mi LEFT JOIN inventory_items ii ON mi.inventory_item_id = ii.id
     WHERE mi.is_available = 1 AND ii.is_liquor = 1 AND (mi.name IS NULL OR length(trim(mi.name)) < 4)`)
    .forEach(r => console.log(JSON.stringify(r)))

  db.close()
}
main().catch(e => { console.error(e); process.exit(1) })
