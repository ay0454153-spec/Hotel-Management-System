// READ-ONLY: which of the 75 remaining pegCheck gaps are SPIRIT brands,
// and do their 30/60/90 rows actually exist in DB now?
const fs = require('fs')
const path = require('path')
const os = require('os')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')

const brand = s => String(s || '').replace(/\(\s*\d+\s*\)/g, ' ').replace(/\d+\s*ml/gi, ' ')
  .replace(/\((os|pet|can|bottle|glass|tin|pkt|pack)\)/gi, ' ')
  .replace(/\b(os|pet|can|bottle|glass|tin|pkt|pack)\b/gi, ' ')
  .toLowerCase().replace(/[^a-z0-9]/g, '')

initSqlJs().then(SQL => {
  const tmp = path.join(os.tmpdir(), 'dpl-gs-' + Date.now() + '.db')
  fs.copyFileSync(DB, tmp)
  const db = new SQL.Database(fs.readFileSync(tmp))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }

  const o = JSON.parse(fs.readFileSync('scripts/_deepali_audit_out.json', 'utf8'))
  const menu = all(`SELECT m.name, m.peg_size_ml, m.is_available, c.name cname FROM menu_items m LEFT JOIN categories c ON c.id=m.category_id`)
  const SPIRIT = new Set(['liquor', 'whisky', 'rum', 'vodka', 'gin', 'scotch', 'brandy'])
  const byBrand = {}
  for (const m of menu) (byBrand[brand(m.name)] = byBrand[brand(m.name)] || []).push(m)

  const spiritGaps = []
  for (const g of o.pegCheck) {
    const b = brand(g.xlsx)
    const rows = byBrand[b] || []
    const cat = (rows.find(r => SPIRIT.has(String(r.cname || '').toLowerCase())) || {}).cname
    if (!cat) continue
    const pegs = rows.filter(r => r.peg_size_ml < 180).map(r => `${r.peg_size_ml}${r.is_available ? '' : '(h)'}`)
    spiritGaps.push({ xlsx: g.xlsx, dbBrand: b, cat, pegs: pegs.join(','), missing: g.missingPegs })
  }
  console.log(JSON.stringify({ spiritGaps: spiritGaps.length, spiritGaps }, null, 1))
  db.close(); fs.unlinkSync(tmp)
}).catch(e => { console.log('ERR', e.message); process.exit(1) })
