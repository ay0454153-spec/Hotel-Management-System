// 'order_items has no column named price_overridden' — the codebase never
// writes that column, so hunt for it inside the DB itself: triggers, views,
// and the order_items column list, per client DB.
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
      const uv = all('PRAGMA user_version')[0].user_version
      const cols = all("PRAGMA table_info(order_items)").map(c => c.name)
      // every trigger/view/index whose SQL mentions price_overridden
      const hits = all("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql LIKE '%price_overridden%'")
      const trig = all("SELECT name, tbl_name FROM sqlite_master WHERE type='trigger' AND tbl_name='order_items'")
      console.log(`\n==== ${key} | user_version=${uv} ====`)
      console.log('order_items cols:', JSON.stringify(cols))
      console.log('order_items triggers:', JSON.stringify(trig))
      console.log('sqlite_master hits w/ price_overridden:', JSON.stringify(hits, null, 1))
      // also: does schema_migrations table exist, what's its max
      try { console.log('schema_version row:', JSON.stringify(all('SELECT MAX(version) v FROM schema_migrations')[0])) } catch {}
    } finally { db.close() }
  }
}
main().catch(e => { console.error(e); process.exit(1) })
