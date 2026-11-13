// EXECUTE: final deepali fixes (app must be closed).
// 1) Classic Gold 180ml [786]: price=150 + insert 30/60/90 pegs derived
// 2) Manthan Red 375ml [361]: category -> Wine (match its 750ml sibling)
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')

initSqlJs().then(SQL => {
  const bak = DB + `.pre-finalfix-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.bak`
  fs.copyFileSync(DB, bak)
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  const run = (s, p = []) => { const st = db.prepare(s); st.bind(p); st.step(); st.free() }
  const log = {}

  // --- 1) Classic Gold ---
  const cg = all(`SELECT * FROM menu_items WHERE id=786`)[0]
  if (!cg) { log.cg = 'row 786 missing'; }
  else {
    run(`UPDATE menu_items SET price=150 WHERE id=786`)
    log.cgPrice = '786 -> 150'
    const existing = all(`SELECT peg_size_ml FROM menu_items WHERE name LIKE 'Classic Gold%' AND peg_size_ml<180`).map(r => r.peg_size_ml)
    log.cgPegs = []
    for (const p of [30, 60, 90]) {
      if (existing.includes(p)) continue
      const price = Math.round(150 * p / 180)
      run(`INSERT INTO menu_items (category_id, name, description, price, is_available, inventory_item_id,
            peg_size_ml, barcode, created_at, category, is_liquor, external_id, import_source, short_code,
            recipe_exempt, track_stock)
          VALUES (?, ?, '', ?, 1, ?, ?, NULL, datetime('now'), ?, ?, NULL, 'peg_derive', ?, ?, ?)`,
        [cg.category_id, `Classic Gold ${p}ml`, price, cg.inventory_item_id, p, cg.category, cg.is_liquor,
         cg.short_code, cg.recipe_exempt, cg.track_stock])
      log.cgPegs.push(`Classic Gold ${p}ml = ${price}`)
    }
  }

  // --- 2) Manthan 375 -> Wine ---
  const wine = all(`SELECT id FROM categories WHERE name='Wine'`)[0]
  if (!wine) { log.manthan = 'Wine cat missing'; }
  else {
    run(`UPDATE menu_items SET category_id=?, category='Wine' WHERE id=361`, [wine.id])
    log.manthan = `361 -> Wine (cat ${wine.id})`
  }

  fs.writeFileSync(DB, Buffer.from(db.export()))
  log.verify = {
    cg: all(`SELECT name, price, peg_size_ml, is_available FROM menu_items WHERE name LIKE 'Classic Gold%' ORDER BY peg_size_ml`),
    manthan: all(`SELECT id, name, category FROM menu_items WHERE id IN (361,362)`),
    counts: all(`SELECT COUNT(*) total, SUM(is_available) avail FROM menu_items`)[0],
  }
  db.close()
  fs.writeFileSync('scripts/_deepali_finalfix_out.json', JSON.stringify(log, null, 1))
  console.log(JSON.stringify(log.cgPegs) + ' | ' + log.manthan)
}).catch(e => { console.log('ERR', e.message); process.exit(1) })
