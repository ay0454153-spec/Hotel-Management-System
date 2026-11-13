// Deepali category reconcile — writes live DB (backup first), then copies handover to Downloads.
// Client-true split: Strong Beer / Mild Beer / Brandy cats recreated; Liquor+Beer catch-alls emptied and deleted.
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
const BAK = DB.replace(/\.db$/, `.pre-catreconcile-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.bak`)
const OUT_DIR = 'C:\\Users\\sachR\\Downloads\\Hotel_Deepali'
const OUT = path.join(OUT_DIR, 'samindra.db')

initSqlJs().then(SQL => {
  fs.copyFileSync(DB, BAK)
  console.log('backup:', BAK)
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  const run = (s, p = []) => { const st = db.prepare(s); st.bind(p); st.step(); st.free() }
  const one = (s, p = []) => all(s, p)[0]
  const catCols = all('PRAGMA table_info(categories)').map(c => c.name)
  console.log('categories cols:', catCols.join(','))

  db.run('BEGIN')
  try {
    // ---- 1. create missing categories (idempotent by name) ----
    const mkCat = (name, type, sort) => {
      const ex = one('SELECT id FROM categories WHERE name=?', [name])
      if (ex) { console.log(`cat exists: ${name} id=${ex.id}`); return ex.id }
      const cols = ['name', 'item_type'], vals = [name, type]
      if (catCols.includes('sort_order')) { cols.push('sort_order'); vals.push(sort) }
      if (catCols.includes('created_at')) { cols.push('created_at'); vals.push(new Date().toISOString().replace('T', ' ').slice(0, 19)) }
      run(`INSERT INTO categories (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, vals)
      const id = one('SELECT id FROM categories WHERE name=?', [name]).id
      console.log(`cat created: ${name} id=${id} type=${type}`)
      return id
    }
    const C = {
      'Whisky': one("SELECT id FROM categories WHERE name='Whisky'").id,
      'Vodka': one("SELECT id FROM categories WHERE name='Vodka'").id,
      'Scotch': one("SELECT id FROM categories WHERE name='Scotch'").id,
      'Rum': one("SELECT id FROM categories WHERE name='Rum'").id,
      'Gin': one("SELECT id FROM categories WHERE name='Gin'").id,
      'Wine': one("SELECT id FROM categories WHERE name='Wine'").id,
      'Breezer': one("SELECT id FROM categories WHERE name='Breezer'").id,
      'Strong Beer': mkCat('Strong Beer', 'bar', 10),
      'Mild Beer': mkCat('Mild Beer', 'bar', 11),
      'Brandy': mkCat('Brandy', 'bar', 12),
      'Cigarettes': one("SELECT id FROM categories WHERE name='Cigarettes'").id,
      'Cold Drinks': one("SELECT id FROM categories WHERE name='Cold Drinks'").id,
      'Snacks': one("SELECT id FROM categories WHERE name='Snacks'").id,
      'Grocery': mkCat('Grocery', 'kitchen', 50),
      'Vegetables': mkCat('Vegetables', 'kitchen', 50),
      'Dairy Product': mkCat('Dairy Product', 'kitchen', 50),
      'Disposable': mkCat('Disposable', 'kitchen', 50),
    }
    // inventory text -> menu cat id (before text renames)
    const INV2CAT = {
      'Whisky': 'Whisky', 'Vodka': 'Vodka', 'Scotch': 'Scotch', 'Rum': 'Rum', 'Gin': 'Gin',
      'Wines': 'Wine', 'Wine': 'Wine', 'Brandy': 'Brandy', 'Breezer': 'Breezer',
      'Strong Beer': 'Strong Beer', 'Mild Beer': 'Mild Beer',
    }

    // ---- 2. rehome menu items under Liquor(3) and Beer(24) by linked SKU category ----
    for (const src of [3, 24]) {
      const rows = all(`SELECT m.id, m.name, i.category invcat FROM menu_items m LEFT JOIN inventory_items i ON i.id=m.inventory_item_id WHERE m.category_id=?`, [src])
      let moved = 0, skipped = []
      for (const r of rows) {
        const catName = INV2CAT[r.invcat]
        if (!catName || !C[catName]) { skipped.push(`${r.id}:${r.name}(${r.invcat})`); continue }
        run('UPDATE menu_items SET category_id=?, category=? WHERE id=?', [C[catName], catName, r.id])
        moved++
      }
      console.log(`rehomed cat ${src}: ${moved} moved, ${skipped.length} skipped`, skipped.slice(0, 10))
    }

    // ---- 3. bad peg links ----
    run('UPDATE menu_items SET inventory_item_id=644 WHERE id=914') // OC 60ml -> OC Prestige 180ml Pet (siblings' SKU)
    run('UPDATE menu_items SET inventory_item_id=631 WHERE id=865') // King Steven 60ml -> KS Blue 180ml Pet
    console.log('bad links fixed: 914->644, 865->631')

    // ---- 4. inventory_items.category text renames ----
    const renames = [['Wines', 'Wine'], ['Cigaratte', 'Cigarettes'], ['Beverage', 'Cold Drinks'], ['Food', 'Grocery']]
    for (const [from, to] of renames) {
      run('UPDATE inventory_items SET category=? WHERE category=?', [to, from])
      const n = one('SELECT changes() n').n
      console.log(`inv text: ${from} -> ${to} (${n} rows)`)
    }

    // ---- 5. other tables referencing categories 3/24 before delete ----
    for (const t of all("SELECT name FROM sqlite_master WHERE type='table'")) {
      const cols = all(`PRAGMA table_info(${t.name})`).map(c => c.name)
      if (cols.includes('category_id') && t.name !== 'categories') {
        const refs = all(`SELECT COUNT(*) n FROM ${t.name} WHERE category_id IN (3,24)`)[0].n
        if (refs) console.log(`WARN: ${t.name} still references cat 3/24 x${refs}`)
      }
    }
    const menuLeft = one('SELECT COUNT(*) n FROM menu_items WHERE category_id IN (3,24)').n
    if (menuLeft === 0) {
      run('DELETE FROM categories WHERE id IN (3,24)')
      console.log('deleted empty cats: Liquor(3), Beer(24)')
    } else console.log(`KEEP Liquor/Beer — ${menuLeft} menu items still reference`)

    // ---- 6. sanity inside tx ----
    const orphans = all(`SELECT DISTINCT category c FROM inventory_items WHERE category NOT IN (SELECT name FROM categories)`)
    console.log('orphan inv categories remaining:', JSON.stringify(orphans))
    db.run('COMMIT')
  } catch (e) { db.run('ROLLBACK'); console.log('TX FAILED — rolled back:', e.message); process.exit(1) }

  fs.writeFileSync(DB, Buffer.from(db.export()))
  console.log('wrote:', DB)

  // ---- verify ----
  const integ = all('PRAGMA integrity_check')[0]
  const fk = all('PRAGMA foreign_key_check')
  console.log('integrity:', JSON.stringify(integ), '| fk violations:', fk.length)
  console.log('final cats:', all("SELECT id,name,item_type FROM categories ORDER BY item_type,id").map(r => `${r.id}:${r.name}(${r.item_type})`).join(' '))

  db.close()
  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true })
  fs.copyFileSync(DB, OUT)
  console.log('handover copy:', OUT, fs.statSync(OUT).size, 'bytes')
}).catch(e => { console.log('ERR', e.message); process.exit(1) })
