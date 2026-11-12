// Delete 'ac1'/'home_delivery' from the git-tracked seed DB so restores and
// fresh installs don't resurrect the dead tiers. .bak copy made first.
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')

const SEED = path.join(process.cwd(), 'resources', 'seed', 'samindra.db')
const BACKUP = SEED + '.pre-tierclean.bak'

initSqlJs().then(SQL => {
  fs.copyFileSync(SEED, BACKUP)
  console.log('backup ->', BACKUP)
  const db = new SQL.Database(fs.readFileSync(SEED))
  const tiersIn = () => {
    const st = db.prepare(`SELECT tier, COUNT(*) n FROM menu_item_prices GROUP BY tier ORDER BY tier`)
    const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o
  }
  console.log('before:', JSON.stringify(tiersIn()))
  const st = db.prepare(`DELETE FROM menu_item_prices WHERE tier IN ('ac1','home_delivery')`)
  st.step(); st.free()
  fs.writeFileSync(SEED, Buffer.from(db.export()))
  console.log('after :', JSON.stringify(tiersIn()))
  db.close()
}).catch(e => { console.log('ERR', e); process.exit(1) })
