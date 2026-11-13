// Split unavailable menu rows into: master SKUs wrongly disabled vs non-master leftovers.
const XLSX = require('xlsx')
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
const STOP = new Set(['ml', 'pet', 'can', 'bottle', 'sealed', 'pk', 'pack', 'os', 'whisky', 'whiskey', 'scotch', 'bourbon', 'rum', 'vodka', 'gin', 'brandy', 'beer', 'wine', 'lager', 'ale', 'tequila', 'liquor', 'premium', 'classic', 'strong', 'mild', 'magnum', 'blended', 'flavoured', 'flavored', 'the', 'no', 'nv'])
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '')
const toks = s => new Set(String(s || '').toLowerCase().replace(/[^a-z0-9\s]+/g, ' ').split(/\s+/).filter(w => w && !STOP.has(w) && !/^\d+$/.test(w)))
const master = XLSX.utils.sheet_to_json(XLSX.readFile('C:/Users/sachR/Downloads/Dipali_Hotel_Menu_Master_SCM_Checked.xlsx').Sheets['Dipali Hotel Menu'], { header: 1 }).slice(1).filter(r => r[4])
  .map(r => ({ name: String(r[4]).trim(), brand: String(r[1] || '').trim(), toks: toks(String(r[4])), btoks: toks(String(r[1] || '')) }))
const lev = (a, b) => { const m = a.length, n = b.length; if (Math.abs(m - n) > 1) return 2; const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]); for (let j = 0; j <= n; j++) d[0][j] = j; for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[m][n] }
const teq = (a, b) => a === b || (a.length >= 4 && b.startsWith(a)) || (b.length >= 4 && a.startsWith(b)) || lev(a, b) <= 1
const subset = (a, b) => [...a].every(t => [...b].some(u => teq(t, u)))
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const rows = db.exec('SELECT id,name,price,peg_size_ml,inventory_item_id FROM menu_items WHERE is_available=0 ORDER BY name')[0].values
  const masterRows = [], leftovers = []
  for (const [id, name, price, peg, iid] of rows) {
    const t = toks(name)
    const hit = master.find(m => norm(m.name) === norm(name) || subset(t, m.toks) || subset(m.toks, t) || subset(t, m.btoks))
    if (hit) masterRows.push({ id, name, peg, hit: hit.name })
    else leftovers.push({ id, name, peg, price, iid })
  }
  console.log(`unavailable: ${rows.length} total`)
  console.log(`\nMASTER SKUs DISABLED (${masterRows.length}) — must flip available:`)
  masterRows.forEach(r => console.log(`  #${r.id} "${r.name}" peg=${r.peg} -> master "${r.hit}"`))
  console.log(`\nNON-MASTER leftovers (${leftovers.length}) — purge candidates:`)
  leftovers.forEach(r => console.log(`  #${r.id} "${r.name}" peg=${r.peg} Rs${r.price} inv=${r.iid}`))
  db.close()
})
