// Full schema diff: prince (reference, ran every prince-bar migration) vs
// hotel-deepali (stamped v31-33 from the client-upgrade branch — different
// migrations under the same numbers). Lists tables + columns deepali lacks.
const path = require('path')
const initSqlJs = require('sql.js')
const fs = require('fs')

async function main() {
  const SQL = await initSqlJs()
  const root = path.join(process.env.APPDATA, 'samindra', 'clients')
  const schema = (key) => {
    const db = new SQL.Database(fs.readFileSync(path.join(root, key, 'samindra.db')))
    const all = (sql) => { const st = db.prepare(sql); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
    const out = {}
    for (const t of all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")) {
      out[t.name] = all(`PRAGMA table_info(${t.name})`).map(c => `${c.name} ${c.type}${c.notnull ? ' NOT NULL' : ''}${c.dflt_value != null ? ' DEFAULT ' + c.dflt_value : ''}`)
    }
    const idx = all("SELECT name, tbl_name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'").map(i => `${i.tbl_name}.${i.name}`)
    db.close()
    return { tables: out, idx }
  }
  const P = schema('prince'), D = schema('hotel-deepali')

  console.log('=== TABLES missing in deepali ===')
  for (const t of Object.keys(P.tables)) if (!D.tables[t]) console.log('  -', t)
  console.log('\n=== COLUMNS missing in deepali ===')
  for (const t of Object.keys(P.tables)) {
    if (!D.tables[t]) continue
    const have = new Set(D.tables[t].map(c => c.split(' ')[0]))
    for (const c of P.tables[t]) if (!have.has(c.split(' ')[0])) console.log(`  - ${t}.${c}`)
  }
  console.log('\n=== INDEXES missing in deepali ===')
  for (const i of P.idx) if (!D.idx.includes(i)) console.log('  -', i)
  console.log('\n=== extra in deepali (not in prince) ===')
  for (const t of Object.keys(D.tables)) if (!P.tables[t]) console.log('  + table', t)
  for (const t of Object.keys(D.tables)) {
    if (!P.tables[t]) continue
    const have = new Set(P.tables[t].map(c => c.split(' ')[0]))
    for (const c of D.tables[t]) if (!have.has(c.split(' ')[0])) console.log(`  + ${t}.${c}`)
  }
}
main().catch(e => { console.error(e); process.exit(1) })
