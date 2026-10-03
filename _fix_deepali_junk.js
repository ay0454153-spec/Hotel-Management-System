// Neutralize the junk 'fs df' NULL-peg menu row in hotel-deepali.
// Check refs first: if any order/bill/ticket row points at it, mark
// unavailable (hidden) instead of deleting so history stays intact.
const path = require('path')
const initSqlJs = require('sql.js')
const fs = require('fs')

async function main() {
  const SQL = await initSqlJs()
  const file = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
  const db = new SQL.Database(fs.readFileSync(file))
  const all = (sql, p = []) => { const st = db.prepare(sql); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  const one = (sql, p = []) => all(sql, p)[0] || null

  const rows = all(`SELECT id, name, price, is_available FROM menu_items WHERE peg_size_ml IS NULL AND inventory_item_id IS NULL AND name = 'fs df'`)
  console.log('found:', JSON.stringify(rows))
  if (!rows.length) { console.log('nothing to do'); db.close(); return }

  for (const r of rows) {
    const refs = []
    for (const [t, c] of [['order_items','menu_item_id'],['bill_items','menu_item_id'],['kot_items','menu_item_id'],['bar_order_items','menu_item_id'],['menu_item_prices','menu_item_id']]) {
      const has = one(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`, [t])
      if (!has) continue
      const n = one(`SELECT COUNT(*) n FROM ${t} WHERE ${c}=?`, [r.id])?.n || 0
      if (n) refs.push(`${t}:${n}`)
    }
    console.log(`id=${r.id} refs: ${refs.length ? refs.join(', ') : 'none'}`)

    if (refs.length) {
      db.run('UPDATE menu_items SET is_available = 0 WHERE id = ?', [r.id])
      console.log(`  → marked unavailable (has history)`)
    } else {
      db.run('DELETE FROM menu_items WHERE id = ?', [r.id])
      console.log(`  → deleted (no references)`)
    }
  }
  fs.writeFileSync(file, Buffer.from(db.export()))
  db.close()
  console.log('saved')
}
main().catch(e => { console.error(e); process.exit(1) })
