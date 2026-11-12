// READ-ONLY: every ambiguous dup row vs its own CSV row — find coverage gaps.
const fs = require('fs')
const path = require('path')
const os = require('os')
const initSqlJs = require('sql.js')

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')
const CSV = 'C:/Users/sachR/Downloads/menu1.csv'
const AREAS = [['AC', 'ac'], ['Restaurant', 'restaurant'], ['Lobby', 'lobby'], ['Counter', 'counter'], ['HUT', 'hut'], ['Parcel', 'parcel']]
const IDS = [204, 419, 1136, 1148, 1138, 1146]

initSqlJs().then(SQL => {
  const tmp = path.join(os.tmpdir(), 'sar-dup-' + Date.now() + '.db')
  fs.copyFileSync(DB, tmp)
  const db = new SQL.Database(fs.readFileSync(tmp))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }

  const lines = fs.readFileSync(CSV, 'utf8').split(/\r?\n/).filter(l => l.trim())
  const hdr = lines[0].split(',').map(h => h.trim())
  const ni = hdr.indexOf('ItemName')
  const ai = {}; for (const [c] of AREAS) ai[c] = hdr.indexOf(c)
  const csvRow = {}
  for (const ln of lines.slice(1)) { const c = ln.split(','); csvRow[(c[ni] || '').trim()] = c }

  // name -> csv row (exact ItemName match)
  for (const id of IDS) {
    const m = all(`SELECT m.id, m.name, m.is_available,
        (SELECT GROUP_CONCAT(tier||'='||price,';') FROM menu_item_prices p WHERE p.menu_item_id=m.id) tiers
      FROM menu_items m WHERE m.id=?`, [id])[0]
    if (!m) { console.log(`[${id}] gone`); continue }
    const tiers = {}
    if (m.tiers) for (const t of m.tiers.split(';')) { const [k, v] = t.split('='); tiers[k] = parseFloat(v) }
    const c = csvRow[m.name]
    console.log(`[${id}] ${m.name} avail=${m.is_available} csvRow=${c ? 'yes' : 'NO'}`)
    if (c) {
      for (const [col, tk] of AREAS) {
        const csv = parseFloat(c[ai[col]])
        const dbt = tiers[tk]
        const flag = (dbt == null && csv > 0) ? '  <-- MISSING' : (dbt != null && !isNaN(csv) && Math.abs(dbt - csv) >= 0.01 ? '  <-- DIFF' : '')
        if (flag) console.log(`    ${col}: db=${dbt == null ? 'NONE' : dbt} csv=${csv}${flag}`)
      }
    }
    console.log(`    all tiers: ${m.tiers || 'NONE'}`)
  }
  db.close(); fs.unlinkSync(tmp)
}).catch(e => { console.log('ERR', e); process.exit(1) })
