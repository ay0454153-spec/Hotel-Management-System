// DEDUP: 13 SCM codes live on 2 items each (proper excise-named SKU vs
// short-name junk SKU). Winner = better token match to the code's master row.
// Loser items: clear scm, relink their menu rows to the winner, then purge.
// Royal Challenge (#5/#230) untouched — code pending.
// Usage: node _fix_dup_scm.js [--apply]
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
  'magnum', 'blended', 'flavoured', 'flavored', 'the', 'no', 'nv', 's', 'i', 'b'])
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
const overlap = (a, b) => [...a].filter(t => [...b].some(u => teq(t, u))).length

const master = XLSX.utils.sheet_to_json(XLSX.readFile('C:/Users/sachR/Downloads/Dipali_Hotel_Menu_Master_SCM_Checked.xlsx').Sheets['Dipali Hotel Menu'], { header: 1 }).slice(1)
  .filter(r => r[4]).map(r => ({ brand: String(r[1] || '').trim(), scm: String(r[2] || '').trim(), menuName: String(r[4]).trim() }))
master.forEach(m => { m.toks = toks(m.menuName); m.btoks = toks(m.brand) })

initSqlJs().then(SQL => {
  if (APPLY) fs.copyFileSync(DB, DB + '.dedup.bak')
  const db = new SQL.Database(fs.readFileSync(DB))
  const q = s => db.exec(s)[0]?.values || []
  const run = s => { if (APPLY) db.run(s) }
  const hasCol = (t, c) => db.exec(`PRAGMA table_info(${t})`)[0].values.some(r => r[1] === c)

  const dups = q(`SELECT scm_item_code,id,name FROM inventory_items
    WHERE scm_item_code IN (SELECT scm_item_code FROM inventory_items WHERE scm_item_code IS NOT NULL
      GROUP BY scm_item_code HAVING COUNT(*)>1) ORDER BY scm_item_code`)
  const byCode = new Map()
  dups.forEach(([code, id, name]) => { if (!byCode.has(code)) byCode.set(code, []); byCode.get(code).push({ id, name, toks: toks(name) }) })

  const losers = []
  for (const [code, items] of byCode) {
    const mrow = master.find(m => norm(m.scm) === norm(code))
    if (!mrow) { console.log(`code ${code}: no master row — skip`); continue }
    const scored = items.map(i => ({ ...i, s: overlap(mrow.toks, i.toks) + overlap(mrow.btoks, i.toks) }))
      .sort((a, b) => b.s - a.s || a.id - b.id)
    const [win, ...lose] = scored
    console.log(`${code}: keep #${win.id} "${win.name}" (s=${win.s}) | drop ${lose.map(l => `#${l.id} "${l.name}" (s=${l.s})`).join(', ')}`)
    losers.push(...lose.map(l => ({ id: l.id, name: l.name, winner: win.id })))
  }

  if (APPLY) {
    run('BEGIN')
    for (const l of losers) {
      // relink menu rows pouring from loser -> winner SKU
      run(`UPDATE menu_items SET inventory_item_id=${l.winner} WHERE inventory_item_id=${l.id}`)
      run(`UPDATE stock_movements SET inventory_item_id=${l.winner} WHERE inventory_item_id=${l.id}`)
      if (hasCol('mrp_history', 'inventory_item_id')) run(`UPDATE mrp_history SET inventory_item_id=${l.winner} WHERE inventory_item_id=${l.id}`)
      run(`UPDATE purchase_items SET inventory_item_id=${l.winner} WHERE inventory_item_id=${l.id}`)
      run(`UPDATE bill_items SET inventory_item_id=NULL WHERE inventory_item_id=${l.id}`)
      run(`UPDATE inventory_items SET parent_item_id=NULL WHERE parent_item_id=${l.id}`)
      run(`DELETE FROM inventory_items WHERE id=${l.id}`)
    }
    run('COMMIT')
    fs.writeFileSync(DB, Buffer.from(db.export()))
    console.log(`\nAPPLIED: ${losers.length} junk SKUs purged, links moved to winners — backup: .dedup.bak`)
  } else console.log('\nDRY RUN — pass --apply')
  db.close()
})
