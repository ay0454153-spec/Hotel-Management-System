// READ-ONLY: do order_items/bill_items denormalize item name/price?
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  for (const t of ['order_items', 'bill_items', 'bills', 'orders']) {
    try { console.log(t + ':', all(`PRAGMA table_info(${t})`).map(c => c.name).join(',')) }
    catch (e) { console.log(t + ': <missing>') }
  }
  // FK list on the item tables — will DELETE on menu_items be blocked?
  for (const t of ['order_items', 'bill_items']) {
    try {
      const fks = all(`PRAGMA foreign_key_list(${t})`)
      console.log(t + ' fks:', JSON.stringify(fks))
    } catch (e) {}
  }
  db.close()
}).catch(e => console.log('ERR', e.message))
