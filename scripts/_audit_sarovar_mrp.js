// READ-ONLY: how many sealed items get the virtual MRP override on sarovar.
const fs = require('fs')
const path = require('path')
const os = require('os')
const initSqlJs = require('sql.js')

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')
const tmp = path.join(os.tmpdir(), 'sar-' + Date.now() + '.db')
fs.copyFileSync(DB, tmp)

initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(tmp))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }

  console.log('SKUs with mrp>0:', all('SELECT COUNT(*) n FROM inventory_items WHERE mrp>0')[0].n)
  console.log('sealed menu items getting VIRTUAL mrp (ii.mrp fallback):',
    all(`SELECT COUNT(DISTINCT mi.id) n FROM menu_items mi JOIN inventory_items ii ON mi.inventory_item_id=ii.id
         WHERE mi.peg_size_ml IS NULL AND ii.is_liquor=1 AND ii.mrp>0
         AND NOT EXISTS(SELECT 1 FROM menu_item_prices p WHERE p.menu_item_id=mi.id AND p.tier='mrp')`)[0].n)
  console.log('menu items with any AREA tier row:',
    all(`SELECT COUNT(*) n FROM menu_items m WHERE EXISTS(SELECT 1 FROM menu_item_prices p WHERE p.menu_item_id=m.id AND p.tier IN ('ac','hut','parcel','counter','restaurant','lobby'))`)[0].n)
  console.log('total available menu items:', all('SELECT COUNT(*) n FROM menu_items WHERE is_available=1')[0].n)

  console.log('--- sealed items: what POS charges (mrpMode) vs per-area tier rates ---')
  const rows = all(`SELECT mi.id,mi.name,ii.mrp,
   (SELECT price FROM menu_item_prices p WHERE p.menu_item_id=mi.id AND p.tier='ac') ac,
   (SELECT price FROM menu_item_prices p WHERE p.menu_item_id=mi.id AND p.tier='lobby') lobby,
   (SELECT price FROM menu_item_prices p WHERE p.menu_item_id=mi.id AND p.tier='hut') hut,
   (SELECT price FROM menu_item_prices p WHERE p.menu_item_id=mi.id AND p.tier='parcel') parcel
   FROM menu_items mi JOIN inventory_items ii ON mi.inventory_item_id=ii.id
   WHERE mi.peg_size_ml IS NULL AND ii.is_liquor=1 AND ii.mrp>0 LIMIT 15`)
  for (const r of rows)
    console.log(' ', r.name.slice(0, 38).padEnd(38), 'CHARGES=' + r.mrp, '| ac=' + r.ac, 'lobby=' + r.lobby, 'hut=' + r.hut, 'parcel=' + r.parcel)

  // what percentage of sealed liquor items are mrp-affected
  const sealLiq = all(`SELECT COUNT(*) n FROM menu_items mi JOIN inventory_items ii ON mi.inventory_item_id=ii.id WHERE mi.peg_size_ml IS NULL AND ii.is_liquor=1`)[0].n
  const aff = all(`SELECT COUNT(DISTINCT mi.id) n FROM menu_items mi JOIN inventory_items ii ON mi.inventory_item_id=ii.id WHERE mi.peg_size_ml IS NULL AND ii.is_liquor=1 AND ii.mrp>0`)[0].n
  console.log(`\nsealed liquor menu items: ${sealLiq}, MRP-overridden on all floors: ${aff}`)

  db.close(); fs.unlinkSync(tmp)
}).catch(e => { console.log('ERR', e); process.exit(1) })
