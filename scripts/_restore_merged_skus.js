// RECOVERY: P3 dedupe merged distinct pack variants (glass vs Pet vs can).
// Restore wrongly-deleted inv rows from .masterrecon.bak, relink menu rows to
// the right SKU, and re-stamp each item with ITS master row's SCM/MRP/barcode/
// display/supplier. Matching = size + packform + token-subset (loose brand key).
// Usage: node _restore_merged_skus.js [--apply]
const XLSX = require('xlsx')
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DIR = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali')
const DB = DIR + '/samindra.db'
const APPLY = process.argv.includes('--apply')

const STOP = new Set(['ml', 'pet', 'can', 'bottle', 'sealed', 'pk', 'pack', 'os',
  'whisky', 'whiskey', 'scotch', 'bourbon', 'rum', 'vodka', 'gin', 'brandy', 'beer',
  'wine', 'lager', 'ale', 'tequila', 'liquor', 'premium', 'classic', 'strong', 'mild',
  'magnum', 'blended', 'flavoured', 'flavored', 'the', 'no', 'nv'])
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '')
const toks = s => new Set(String(s || '').toLowerCase().replace(/[^a-z0-9\s]+/g, ' ')
  .split(/\s+/).filter(w => w && !STOP.has(w) && !/^\d+$/.test(w)))
const pack = s => /\bpet\b/i.test(s) ? 'pet' : (/\bcan\b/i.test(s) ? 'can' : 'glass')
const lev = (a, b) => {
  if (a === b) return 0
  const m = a.length, n = b.length
  if (Math.abs(m - n) > 1) return 2
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)])
  for (let j = 0; j <= n; j++) d[0][j] = j
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
  return d[m][n]
}
const teq = (a, b) => a === b || (a.length >= 4 && b.startsWith(a)) || (b.length >= 4 && a.startsWith(b)) || lev(a, b) <= 1
const subset = (a, b) => [...a].every(t => [...b].some(u => teq(t, u)))
const overlap = (a, b) => [...a].filter(t => [...b].some(u => teq(t, u))).length
// pack gate: pet must match pet; can/glass interchangeable (unmarked DB names)
const packOk = (mPack, cPack) => mPack === 'pet' ? cPack === 'pet' : cPack !== 'pet'

const rows = XLSX.utils.sheet_to_json(XLSX.readFile('C:/Users/sachR/Downloads/Dipali_Hotel_Menu_Master_SCM_Checked.xlsx').Sheets['Dipali Hotel Menu'], { header: 1 }).slice(1)
const master = rows.filter(r => r[4]).map(r => ({
  brand: String(r[1] || '').trim(), scm: String(r[2] || '').trim(),
  size: parseInt(String(r[3] || '')) || 0, menuName: String(r[4]).trim(),
  mrp: Number.isFinite(Number(r[5])) && r[5] != null ? Number(r[5]) : null,
  sp: Number.isFinite(Number(r[6])) && r[6] != null ? Number(r[6]) : null,
  cat: String(r[7] || '').trim(), short: String(r[8] || '').trim(),
  barcode: r[9] ? String(r[9]).trim() : '', trader: String(r[10] || '').trim(),
}))
master.forEach(m => { m.toks = toks(m.menuName); m.btoks = toks(m.brand); m.pack = pack(m.menuName + ' ' + m.brand) })

initSqlJs().then(SQL => {
  if (APPLY) fs.copyFileSync(DB, DB + '.restore.bak')
  const pre = new SQL.Database(fs.readFileSync(DIR + '/samindra.db.masterrecon.bak'))
  const db = new SQL.Database(fs.readFileSync(DB))
  const qq = (d, s) => d.exec(s)[0]?.values || []
  const run = s => { if (APPLY) db.run(s) }

  const curInv = qq(db, 'SELECT id,name,bottle_size_ml FROM inventory_items WHERE is_liquor=1')
    .map(([id, name, sz]) => ({ id, name, sz: Number(sz) || 0, toks: toks(name), pack: pack(name) }))
  const curIds = new Set(curInv.map(i => i.id))
  const lostCols = qq(pre, 'PRAGMA table_info(inventory_items)').map(r => r[1])
  const lost = qq(pre, 'SELECT * FROM inventory_items WHERE is_liquor=1')
    .map(v => Object.fromEntries(v.map((x, i) => [lostCols[i], x])))
    .filter(o => !curIds.has(o.id))
    .map(o => ({ ...o, sz: Number(o.bottle_size_ml) || 0, toks: toks(o.name), pack: pack(o.name) }))

  // score a candidate inv against a master row: size+pack gate, token overlap
  const score = (m, c) => {
    if (m.size && Number(c.sz) !== Number(m.size)) return -1
    if (!packOk(m.pack, c.pack)) return -1
    const a = Math.max(overlap(m.toks, c.toks), overlap(m.btoks, c.toks))
    const ok = subset(m.toks, c.toks) || subset(c.toks, m.toks) || subset(m.btoks, c.toks) || subset(c.toks, m.btoks)
    return ok ? a + (subset(m.toks, c.toks) && subset(c.toks, m.toks) ? 10 : 0) : -1
  }
  const pick = (m, cands) => {
    let best = null, bs = 0
    for (const c of cands) { const s = score(m, c); if (s > bs) { bs = s; best = c } }
    return best
  }

  // 1. match master rows -> inv. Pass 1: strict gates, each item claimed once.
  //    Pass 2: pack-relaxed fallback on unclaimed items (e.g. MM Apple -> Pet).
  const restored = [], stillMissing = []
  const usedLost = new Set(), claimed = new Set()
  const leftover = []
  for (const m of master) {
    const hit = pick(m, curInv.filter(c => !claimed.has(c.id)))
    if (hit) { m.invId = hit.id; claimed.add(hit.id); continue }
    leftover.push(m)
  }
  for (const m of leftover) {
    const soft = { ...m, pack: 'any' }
    const relaxed = (m_, cands) => { let best = null, bs = 0; for (const c of cands) { const s = { size: m_.size } && (m_.size ? (Number(c.sz) === Number(m_.size) ? 0 : -1) : 0) === 0 ? Math.max(overlap(m.toks, c.toks), overlap(m.btoks, c.toks)) + ((subset(m.toks, c.toks) || subset(c.toks, m.toks) || subset(m.btoks, c.toks) || subset(c.toks, m.btoks)) ? 0 : -999) : -1; if (s >= 0 && s > bs) { bs = s; best = c } } return best }
    let hit = relaxed(m, curInv.filter(c => !claimed.has(c.id)))
    if (!hit) { hit = relaxed(m, lost.filter(l => !usedLost.has(l.id))); if (hit) { usedLost.add(hit.id); restored.push(hit); m.restored = hit } }
    if (hit) { m.invId = hit.id; claimed.add(hit.id) }
    else stillMissing.push(m.menuName)
  }
  console.log(`restorable: ${restored.length} | still missing: ${stillMissing.length}`)
  restored.forEach(l => console.log(`  restore #${l.id} "${l.name}" (${l.sz},${l.pack})`))
  stillMissing.forEach(n => console.log(`  NO MATCH: ${n}`))

  if (APPLY) {
    // re-insert lost rows
    for (const l of restored) {
      const cols = Object.keys(l).filter(k => !['toks', 'pack', 'sz'].includes(k))
      db.run(`INSERT INTO inventory_items (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`,
        cols.map(c => l[c]))
    }
    // 2. relink menu rows: name match+pack decides which SKU a row drains
    const menus = qq(db, 'SELECT id,name,peg_size_ml,inventory_item_id FROM menu_items WHERE inventory_item_id IS NOT NULL')
      .map(([id, name, peg, iid]) => ({ id, name, peg, iid, toks: toks(name), pack: pack(name) }))
    const allInv = curInv.concat(restored)
    let rel = 0
    for (const x of menus) {
      const cur = allInv.find(i => i.id === x.iid)
      if (cur && cur.pack === x.pack) continue // already right pack
      const better = allInv.filter(i => i.sz === (x.peg || i.sz) || true) // size gate below
        .map(i => {
          const sub = subset(x.toks, i.toks) || subset(i.toks, x.toks)
          const samePack = i.pack === x.pack
          const isPour = x.peg !== null && Number(x.peg) < Number(i.sz)
          // pours can drain a bottle of any master size in brand; bottle rows want same size
          const sizeOk = isPour ? true : (x.peg === null || Number(x.peg) === Number(i.sz))
          return (sub && samePack && sizeOk) ? { i, s: overlap(x.toks, i.toks) + (i.sz === Number(x.peg) ? 5 : 0) } : null
        }).filter(Boolean).sort((a, b) => b.s - a.s)[0]
      if (better && better.i.id !== x.iid) { rel++; db.run(`UPDATE menu_items SET inventory_item_id=${better.i.id} WHERE id=${x.id}`) }
    }
    console.log(`relinked menu rows: ${rel}`)

    // 3. re-stamp fields per master row onto ITS item
    const supByName = new Map(qq(db, 'SELECT id,name FROM suppliers').map(r => [norm(r[1]), r[0]]))
    let fx = 0
    for (const m of master) {
      if (!m.invId) continue
      const esc = v => String(v).replace(/'/g, "''")
      db.run(`UPDATE inventory_items SET scm_item_code='${esc(m.scm)}', mrp=${m.mrp ?? 'NULL'}, display_name='${esc(m.menuName)}'${m.barcode ? `, barcode='${esc(m.barcode)}'` : ''} WHERE id=${m.invId}`)
      const tn = m.trader.split('/')[0].trim().replace(/-(\d+)$/, '')
      const sid = supByName.get(norm(tn))
      if (sid) db.run(`UPDATE inventory_items SET preferred_supplier_id=${sid} WHERE id=${m.invId}`)
      // bottle row fields
      const brow = menus.find(x => x.iid === m.invId && (x.peg === null || Number(x.peg) === m.size))
        || menus.find(x => norm(x.name) === norm(m.menuName))
      if (brow) db.run(`UPDATE menu_items SET name='${esc(m.menuName)}'${m.sp != null ? `, price=${m.sp}` : ''}${m.short ? `, short_code='${esc(m.short)}'` : ''} WHERE id=${brow.id}`)
      fx++
    }
    console.log(`field-stamped: ${fx} items`)

    fs.writeFileSync(DB, Buffer.from(db.export()))
    console.log('\nAPPLIED — backup: ' + DB + '.restore.bak')
  } else console.log('\nDRY RUN — pass --apply')
  pre.close(); db.close()
})
