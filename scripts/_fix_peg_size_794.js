// Fix menu item 794 "Barrel 24 750 60ml": peg_size_ml=90 should be 60.
// Also scans ALL peg rows for name-size vs peg_size_ml mismatches.
// Writes to the LIVE sarovar DB — backup first. App must be CLOSED.
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')
const BACKUP = DB + '.pre-pegfix-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + '.bak'

initSqlJs().then(SQL => {
  fs.copyFileSync(DB, BACKUP)
  console.log('backup ->', BACKUP)

  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  const run = (s, p = []) => { const st = db.prepare(s); st.bind(p); st.step(); st.free() }

  // 1) Scan every peg row: last <N>ml token in the name is the pour size.
  const pegs = all(`SELECT id, name, peg_size_ml FROM menu_items WHERE peg_size_ml IS NOT NULL`)
  const mismatches = []
  for (const r of pegs) {
    const toks = [...String(r.name).matchAll(/(\d+)\s*ml/gi)].map(m => Number(m[1]))
    const nameSize = toks.length ? toks[toks.length - 1] : null
    if (nameSize && Number(r.peg_size_ml) !== nameSize) {
      mismatches.push({ id: r.id, name: r.name, peg: r.peg_size_ml, nameSize })
    }
  }
  console.log(`\npeg rows=${pegs.length} name-vs-peg mismatches=${mismatches.length}`)
  for (const m of mismatches) console.log(`  [${m.id}] ${m.name}  peg_size_ml=${m.peg} name says ${m.nameSize}`)

  // 2) Fix row 794 (guard: only when it is still the known-wrong row).
  const before = all(`SELECT id, name, peg_size_ml FROM menu_items WHERE id=794`)[0]
  if (before && before.peg_size_ml === 90 && /60\s*ml/i.test(before.name)) {
    run(`UPDATE menu_items SET peg_size_ml=60 WHERE id=794`)
    fs.writeFileSync(DB, Buffer.from(db.export()))
    const after = all(`SELECT id, name, peg_size_ml FROM menu_items WHERE id=794`)[0]
    console.log(`\nFIXED [794] ${after.name}: peg_size_ml ${before.peg_size_ml} -> ${after.peg_size_ml}`)
  } else {
    console.log('\nSKIP: row 794 not in expected state', before)
  }
  db.close()
}).catch(e => { console.log('ERR', e); process.exit(1) })
