// bill_items columns per client DB — is deepali missing price_overridden there too?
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
    const cols = all('PRAGMA table_info(bill_items)').map(c => c.name)
    console.log(key, 'bill_items:', JSON.stringify(cols))
    db.close()
  }
}
main().catch(e => { console.error(e); process.exit(1) })
