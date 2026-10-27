// One-off: seed preferred_supplier_id from the client's old inventory ledger.
// Usage: node scripts/_prefsup-import.js [--apply]
//   default  = dry-run — parses xls, reports match coverage, writes nothing
//   --apply  = backs up the live DB, creates missing suppliers, pins items
const fs = require('fs')
const path = require('path')
const XLSX = require('xlsx')
const initSqlJs = require('sql.js')

const XLS = 'C:/Users/sachR/Downloads/inventory 01-11-23 to 28-12-24.xls'
const APPLY = process.argv.includes('--apply')

const norm = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim()
// 'Penta'/'penta' and 'S V Spirits Pvt LTD'-style casing dupes collapse here.
const partyKey = s => norm(s)
// Display name: keep the first-seen raw casing, tidied.
const partyDisplay = s => String(s).replace(/\s+/g, ' ').trim()

async function main() {
  // ---- xls → item->party ---------------------------------------------------
  const wb = XLSX.readFile(XLS)
  const rows = XLSX.utils.sheet_to_json(wb.Sheets.Sheet1, { header: 1, raw: false, defval: '' }).slice(1)
  const pairs = []                 // [{item, party}]
  const partyNames = new Map()     // partyKey -> display name
  for (const r of rows) {
    const item = String(r[0]).trim()
    const party = String(r[1]).trim()
    if (!item || !party) continue
    pairs.push({ item, party })
    if (!partyNames.has(partyKey(party))) partyNames.set(partyKey(party), partyDisplay(party))
  }
  console.log(`xls: ${pairs.length} item rows, ${partyNames.size} parties (case-normalized)`)

  // ---- live DB --------------------------------------------------------------
  const cj = JSON.parse(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'client.json'), 'utf8'))
  const dbp = path.join(process.env.APPDATA, 'samindra', 'clients', cj.active, 'samindra.db')
  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(dbp))
  console.log(`db: ${dbp}`)

  // existing suppliers
  const supMap = new Map() // partyKey -> id
  const ex = db.exec('SELECT id, name FROM suppliers')
  if (ex.length) ex[0].values.forEach(r => supMap.set(partyKey(r[1]), r[0]))

  // inventory items (skip shells)
  const items = []
  const it = db.exec('SELECT id, name, preferred_supplier_id FROM inventory_items WHERE COALESCE(is_parent_brand,0)=0')
  it[0].values.forEach(r => items.push({ id: r[0], name: r[1], pinned: r[2] }))
  const byName = new Map()   // norm -> item (first wins; dupes logged)
  const dupes = []
  for (const i of items) {
    const k = norm(i.name)
    if (byName.has(k)) dupes.push(i.name)
    else byName.set(k, i)
  }
  if (dupes.length) console.log(`note: ${dupes.length} dup names in DB (first kept): ${dupes.slice(0, 8).join(', ')}`)

  // ---- match ----------------------------------------------------------------
  const plan = []        // {itemId, item, party, partyKey}
  const unmatched = []
  for (const p of pairs) {
    const hit = byName.get(norm(p.item))
    if (hit) plan.push({ itemId: hit.id, item: hit.name, party: p.party, pk: partyKey(p.party) })
    else unmatched.push(p.item)
  }
  console.log(`exact match: ${plan.length}/${pairs.length} rows`)

  // ---- pass 2: brand stem ---------------------------------------------------
  // Old ledger lists sizes the catalog doesn't carry (Ballantine 50, Budweiser
  // 330) — but the same brand under a different size shares one vendor. Strip
  // the trailing size token, and if EVERY xls row of that stem names one party,
  // pin still-unpinned DB items of that stem. Ambiguous stems are skipped.
  const stripSize = s => norm(s).replace(/\s*\d+\s*(ml|l|cl)\s*$/, '').replace(/\s*\d+$/, '').trim()
  const stemParties = new Map()  // stem -> Set(partyKey)
  for (const p of pairs) {
    const st = stripSize(p.item)
    if (!stemParties.has(st)) stemParties.set(st, new Set())
    stemParties.get(st).add(partyKey(p.party))
  }
  const planned = new Set(plan.map(p => p.itemId))
  const stemPartyName = new Map() // stem -> display party (when unambiguous)
  const stemHits = []
  for (const i of items) {
    if (i.pinned || planned.has(i.id)) continue
    const st = stripSize(i.name)
    const ps = stemParties.get(st)
    if (ps && ps.size === 1) {
      const pk = [...ps][0]
      plan.push({ itemId: i.id, item: i.name, party: partyNames.get(pk), pk })
      stemHits.push(`${i.name} -> ${partyNames.get(pk)}`)
      planned.add(i.id)
    }
  }
  console.log(`stem pass: +${stemHits.length} items`)
  stemHits.slice(0, 40).forEach(s => console.log('   ~', s))
  if (stemHits.length > 40) console.log(`   ... +${stemHits.length - 40} more`)
  if (unmatched.length) {
    console.log(`unmatched (${unmatched.length}):`)
    unmatched.slice(0, 60).forEach(u => console.log('   ?', u))
    if (unmatched.length > 60) console.log(`   ... +${unmatched.length - 60} more`)
  }
  // party usage
  const usage = new Map()
  plan.forEach(p => usage.set(p.pk, (usage.get(p.pk) || 0) + 1))
  console.log('party coverage (matched items):')
  ;[...usage.entries()].sort((a, b) => b[1] - a[1]).forEach(([k, n]) =>
    console.log(`   ${String(n).padStart(3)}x  ${partyNames.get(k)}${supMap.has(k) ? `  [exists #${supMap.get(k)}]` : '  [new]'}`))

  if (!APPLY) { console.log('\nDRY RUN — rerun with --apply to write.'); db.close(); return }

  // ---- apply ----------------------------------------------------------------
  const bak = dbp.replace(/\.db$/i, `-pre-prefsup-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.db`)
  fs.copyFileSync(dbp, bak)
  console.log(`backup: ${bak}`)

  db.run('BEGIN')
  try {
    // create missing suppliers
    const insSup = db.prepare('INSERT INTO suppliers (name) VALUES (?)')
    const created = []
    for (const [k, disp] of partyNames) {
      if (supMap.has(k)) continue
      insSup.run([disp])
      const id = db.exec('SELECT last_insert_rowid() id')[0].values[0][0]
      supMap.set(k, id)
      created.push(disp)
    }
    insSup.free()
    // pin items
    const upd = db.prepare('UPDATE inventory_items SET preferred_supplier_id=? WHERE id=?')
    for (const p of plan) upd.run([supMap.get(p.pk), p.itemId])
    upd.free()
    db.run('COMMIT')
    // sql.js is memory-only — export() back to the live file or the
    // change evaporates on close. Run this ONLY while the app is stopped:
    // a running Electron holds its own in-memory copy and saveDb() would
    // clobber this file write.
    fs.writeFileSync(dbp, Buffer.from(db.export()))
    console.log(`created ${created.length} suppliers: ${created.join(', ')}`)
    console.log(`pinned ${plan.length} items`)
  } catch (e) { db.run('ROLLBACK'); throw e }
  db.close()
}

main().catch(e => { console.error(e); process.exit(1) })
