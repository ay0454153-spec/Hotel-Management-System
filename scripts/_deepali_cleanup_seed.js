// EXECUTE (writes): hotel-deepali menu cleanup + peg seed.
// 1) backup  2) DELETE hidden zero-ref non-sheet menu rows
// 3) for each sheet spirit brand: ensure 30/60/90 pegs — revive hidden at
//    derived price or insert new (proportional off ref bottle)
// 4) Kingfisher Strong 500ml can MRP 160->150
// App MUST be closed. Result written to scripts/_deepali_exec_out.json
const fs = require('fs')
const path = require('path')
const XLSX = require('xlsx')
const initSqlJs = require('sql.js')

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
const MENU = 'C:/Users/sachR/Downloads/Menu.xlsx'
const MASTER = 'C:/Users/sachR/Downloads/Dipali_Hotel_Menu_Master_SCM_Checked.xlsx'
const SPIRIT_CATS = new Set(['liquor', 'whisky', 'rum', 'vodka', 'gin', 'scotch', 'brandy'])

const brand = s => String(s || '').replace(/\(\s*\d+\s*\)/g, ' ').replace(/\d+\s*ml/gi, ' ')
  .replace(/\((os|pet|can|bottle|glass|tin|pkt|pack)\)/gi, ' ')
  .replace(/\b(os|pet|can|bottle|glass|tin|pkt|pack)\b/gi, ' ')
  .toLowerCase().replace(/[^a-z0-9]/g, '')
const sizeOf = s => { const m = String(s || '').match(/(\d+)\s*ml/i); return m ? Number(m[1]) : null }
const baseName = (name, size) => {
  const paren = name.match(new RegExp(`^(.*?)\\s*\\(\\s*${size}\\s*Ml\\s*\\)\\s*$`, 'i'))
  if (paren) return { base: paren[1], paren: true }
  const bare = name.replace(new RegExp(`\\s*${size}\\s*ml\\s*$`, 'i'), '')
  return { base: bare.trim() || name, paren: false }
}

initSqlJs().then(SQL => {
  // ---------- backup ----------
  const bak = DB + `.pre-cleanup-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.bak`
  fs.copyFileSync(DB, bak)

  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  const run = (s, p = []) => { const st = db.prepare(s); st.bind(p); st.step(); st.free() }
  const out = { backup: bak }

  // ---------- sheet sets ----------
  const sheetBrands = new Set()
  const wb = XLSX.readFile(MASTER)
  const masterRows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: null })
  for (const r of masterRows) {
    if (r['Menu Name']) sheetBrands.add(brand(r['Menu Name']))
    if (r['Brand Name (दीपाली होटल)']) sheetBrands.add(brand(r['Brand Name (दीपाली होटल)']))
  }
  const wb2 = XLSX.readFile(MENU)
  for (const r of XLSX.utils.sheet_to_json(wb2.Sheets[wb2.SheetNames[0]], { defval: null }))
    if (r['Food']) sheetBrands.add(brand(r['Food']))

  // ---------- refs across every table with menu_item_id ----------
  const refTables = all(`SELECT name FROM sqlite_master WHERE type='table'`).map(t => t.name)
    .filter(t => { try { return all(`PRAGMA table_info(${t})`).some(c => c.name === 'menu_item_id') } catch { return false } })
  const refCounts = {}
  for (const t of refTables)
    for (const r of all(`SELECT menu_item_id, COUNT(*) n FROM ${t} GROUP BY menu_item_id`))
      refCounts[r.menu_item_id] = (refCounts[r.menu_item_id] || 0) + r.n
  out.refTables = refTables

  // ---------- delete hidden zero-ref non-sheet rows ----------
  const removable = all(`SELECT id, name FROM menu_items WHERE is_available=0`)
    .filter(m => !sheetBrands.has(brand(m.name)) && !(refCounts[m.id] > 0))
  for (const m of removable) run(`DELETE FROM menu_items WHERE id=?`, [m.id])
  out.deleted = removable.length
  out.keptHiddenWithRefs = all(`SELECT COUNT(*) n FROM menu_items WHERE is_available=0`).n

  // ---------- peg generation ----------
  const menu = all(`SELECT m.*, c.name cname FROM menu_items m LEFT JOIN categories c ON c.id=m.category_id`)
  const byDbBrand = {}
  for (const m of menu) (byDbBrand[brand(m.name)] = byDbBrand[brand(m.name)] || []).push(m)

  const pegRows = { inserted: [], revived: [], skippedBrands: [] }
  for (const r of masterRows) {
    const menuName = r['Menu Name']; if (!menuName) continue
    const b = brand(menuName)
    const rows = byDbBrand[b] || []
    // reference: available bottle of THIS sheet SKU's size, else brand's available 180ml, else smallest >=180
    const availBottles = rows.filter(m => m.is_available && m.price > 0 && m.peg_size_ml >= 180)
      .sort((a, z) => a.peg_size_ml - z.peg_size_ml)
    const ref = availBottles.find(m => m.peg_size_ml === 180) || availBottles[0]
    if (!ref) continue
    const cat = String(ref.cname || '').toLowerCase()
    if (!SPIRIT_CATS.has(cat)) { pegRows.skippedBrands.push(`${b} (${ref.cname})`); continue }

    const { base, paren } = baseName(ref.name, ref.peg_size_ml)
    for (const p of [30, 60, 90]) {
      const derived = Math.round(ref.price * p / ref.peg_size_ml)
      const existing = rows.find(m => m.peg_size_ml === p)
      if (existing && existing.is_available) continue
      if (existing && !existing.is_available) {
        run(`UPDATE menu_items SET is_available=1, price=?, inventory_item_id=? WHERE id=?`,
          [derived, ref.inventory_item_id, existing.id])
        pegRows.revived.push(`${existing.name} -> ${derived}`)
        continue
      }
      const pname = paren ? `${base} (${p} Ml)` : `${base} ${p}ml`
      run(`INSERT INTO menu_items (category_id, name, description, price, is_available, inventory_item_id,
            peg_size_ml, barcode, created_at, category, is_liquor, external_id, import_source, short_code,
            recipe_exempt, track_stock)
          VALUES (?, ?, '', ?, 1, ?, ?, NULL, datetime('now'), ?, ?, NULL, 'peg_derive', ?, ?, ?)`,
        [ref.category_id, pname, derived, ref.inventory_item_id, p, ref.category, ref.is_liquor,
         ref.short_code, ref.recipe_exempt, ref.track_stock])
      pegRows.inserted.push(`${pname} @ ${derived} (from ${ref.name} ${ref.price})`)
    }
  }
  out.pegs = { inserted: pegRows.inserted.length, revived: pegRows.revived.length,
    skippedBrands: [...new Set(pegRows.skippedBrands)] }
  out.pegSamples = pegRows.inserted.slice(0, 12)

  // ---------- MRP fix ----------
  const kf = all(`SELECT i.id, i.mrp FROM inventory_items i JOIN menu_items m ON m.inventory_item_id=i.id WHERE m.id=868`)[0]
  if (kf && kf.mrp !== 150) { run(`UPDATE inventory_items SET mrp=150 WHERE id=?`, [kf.id]); out.mrpFix = `inv ${kf.id}: ${kf.mrp}->150` }
  else out.mrpFix = kf ? 'already 150' : 'inv row not found'

  fs.writeFileSync(DB, Buffer.from(db.export()))
  out.finalCounts = {
    menu: all(`SELECT COUNT(*) n FROM menu_items`)[0].n,
    available: all(`SELECT COUNT(*) n FROM menu_items WHERE is_available=1`)[0].n,
    hidden: all(`SELECT COUNT(*) n FROM menu_items WHERE is_available=0`)[0].n,
    pegs: all(`SELECT COUNT(*) n FROM menu_items WHERE peg_size_ml<180 AND peg_size_ml IS NOT NULL`)[0].n,
  }
  db.close()
  fs.writeFileSync('scripts/_deepali_exec_out.json', JSON.stringify(out, null, 1))
  console.log(JSON.stringify({ deleted: out.deleted, keptHidden: out.keptHiddenWithRefs, pegs: out.pegs.inserted + ' ins/' + out.pegs.revived + ' rev', mrpFix: out.mrpFix, final: out.finalCounts }))
}).catch(e => { console.log('ERR', e.message); process.exit(1) })
