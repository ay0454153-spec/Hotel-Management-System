// EXECUTE: delete the 23 hidden non-sheet menu rows that have sales refs.
// Safety gate first: EVERY table referencing menu_items must have
// on_delete SET NULL / CASCADE / NO ACTION-no-fk, else abort.
// Backup taken. App must be closed.
const fs = require('fs')
const path = require('path')
const XLSX = require('xlsx')
const initSqlJs = require('sql.js')

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
const MASTER = 'C:/Users/sachR/Downloads/Dipali_Hotel_Menu_Master_SCM_Checked.xlsx'
const MENU = 'C:/Users/sachR/Downloads/Menu.xlsx'

const brand = s => String(s || '').replace(/\(\s*\d+\s*\)/g, ' ').replace(/\d+\s*ml/gi, ' ')
  .replace(/\((os|pet|can|bottle|glass|tin|pkt|pack)\)/gi, ' ')
  .replace(/\b(os|pet|can|bottle|glass|tin|pkt|pack)\b/gi, ' ')
  .toLowerCase().replace(/[^a-z0-9]/g, '')

initSqlJs().then(SQL => {
  const bak = DB + `.pre-purge-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.bak`
  fs.copyFileSync(DB, bak)
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  const run = (s, p = []) => { const st = db.prepare(s); st.bind(p); st.step(); st.free() }

  // ---- safety gate: every table w/ menu_item_id col must null/cascade on delete ----
  const tables = all(`SELECT name FROM sqlite_master WHERE type='table'`).map(t => t.name)
  const refTables = tables.filter(t => { try { return all(`PRAGMA table_info(${t})`).some(c => c.name === 'menu_item_id') } catch { return false } })
  const unsafe = []
  for (const t of refTables) {
    const fk = all(`PRAGMA foreign_key_list(${t})`).find(f => f.from === 'menu_item_id' && f.table === 'menu_items')
    if (fk && !['SET NULL', 'CASCADE'].includes(fk.on_delete.toUpperCase())) unsafe.push(`${t}:${fk.on_delete}`)
    // no declared FK = can't block delete; log tables keep dangling ids by design
  }
  if (unsafe.length) { console.log('ABORT unsafe refs:', unsafe); db.close(); return }
  console.log('gate ok — refTables:', refTables.join(','))

  // ---- sheet brand set ----
  const sheetBrands = new Set()
  for (const r of XLSX.utils.sheet_to_json(XLSX.readFile(MASTER).Sheets[XLSX.readFile(MASTER).SheetNames[0]], { defval: null })) {
    if (r['Menu Name']) sheetBrands.add(brand(r['Menu Name']))
    if (r['Brand Name (दीपाली होटल)']) sheetBrands.add(brand(r['Brand Name (दीपाली होटल)']))
  }
  for (const r of XLSX.utils.sheet_to_json(XLSX.readFile(MENU).Sheets[XLSX.readFile(MENU).SheetNames[0]], { defval: null }))
    if (r['Food']) sheetBrands.add(brand(r['Food']))

  // ---- delete hidden non-sheet rows (all of them now) ----
  const doomed = all(`SELECT id, name FROM menu_items WHERE is_available=0`)
    .filter(m => !sheetBrands.has(brand(m.name)))
  console.log('deleting', doomed.length)
  for (const m of doomed) run(`DELETE FROM menu_items WHERE id=?`, [m.id])

  const orphans = {}
  for (const t of refTables) orphans[t] = all(`SELECT COUNT(*) n FROM ${t} WHERE menu_item_id IS NOT NULL AND menu_item_id NOT IN (SELECT id FROM menu_items)`)[0].n

  fs.writeFileSync(DB, Buffer.from(db.export()))
  const final = {
    deleted: doomed.length,
    remainingHidden: all(`SELECT COUNT(*) n FROM menu_items WHERE is_available=0`)[0].n,
    total: all(`SELECT COUNT(*) n FROM menu_items`)[0].n,
    avail: all(`SELECT COUNT(*) n FROM menu_items WHERE is_available=1`)[0].n,
    orphanedRefs: orphans,
  }
  db.close()
  fs.writeFileSync('scripts/_deepali_purge_out.json', JSON.stringify(final, null, 1))
  console.log(JSON.stringify(final))
}).catch(e => { console.log('ERR', e.message); process.exit(1) })
