// Per-client schema_version rows — which migrations each DB actually ran.
const path = require('path')
const initSqlJs = require('sql.js')
const fs = require('fs')

async function main() {
  const SQL = await initSqlJs()
  const root = path.join(process.env.APPDATA, 'samindra', 'clients')
  for (const key of fs.readdirSync(root)) {
    const f = path.join(root, key, 'samindra.db')
    if (!fs.existsSync(f)) continue
    const db = new SQL.Database(fs.readFileSync(f))
    const all = (sql) => { const st = db.prepare(sql); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
    try {
      const vers = all('SELECT version FROM schema_version ORDER BY version').map(r => r.version)
      console.log(`${key}: ${vers.length} rows — [${vers.join(',')}]`)
    } catch (e) { console.log(`${key}: schema_version error — ${e.message}`) }
    db.close()
  }
}
main().catch(e => { console.error(e); process.exit(1) })
