// Verifies the merged-table label pipeline against a COPY of the live DB.
// Never writes to the real database file.
const fs = require('fs')
const path = require('path')
const os = require('os')
const initSqlJs = require('sql.js')
const { liveTableLabelSql, resolveLiveTableLabel } = require('../electron/utils/tableLabel')

async function main() {
  const SQL = await initSqlJs()
  const dbPath = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'samindra.db')
  const db = new SQL.Database(fs.readFileSync(dbPath))
  const one = (q, p = []) => { const s = db.prepare(q); s.bind(p); const r = s.step() ? s.getAsObject() : null; s.free(); return r }
  const all = (q, p = []) => { const s = db.prepare(q); s.bind(p); const rows = []; while (s.step()) rows.push(s.getAsObject()); s.free(); return rows }
  let fails = 0
  const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); if (!ok) fails++ }

  // Schema prerequisites (v41 may not be applied until the app restarts)
  const cols = (t) => all(`PRAGMA table_info(${t})`).map(c => c.name)
  const hasMergedInto = cols('tables').includes('merged_into')
  check('tables.merged_into exists', hasMergedInto)
  if (!cols('bills').includes('table_label')) {
    db.run('ALTER TABLE bills ADD COLUMN table_label TEXT NULL')
    console.log('      (added bills.table_label on the copy to simulate v41)')
  }

  // 1. Single table → label equals table_number exactly
  const single = one(`SELECT t.table_number, ${liveTableLabelSql('t')} AS label FROM tables t WHERE t.merged_into IS NULL AND NOT EXISTS (SELECT 1 FROM tables m WHERE m.merged_into = t.id) LIMIT 1`)
  check('single table label unchanged', single && single.label === single.table_number, `${single?.table_number} -> ${single?.label}`)

  // 2. Simulate a group on the copy: G6(22), G7(23) -> G5(21)
  db.run('UPDATE tables SET merged_into = 21 WHERE id IN (22, 23)')
  const host = one(`SELECT ${liveTableLabelSql('t')} AS label FROM tables t WHERE t.id = 21`)
  check('host live label', host?.label === 'G5 + G6 + G7', host?.label)
  check('resolveLiveTableLabel helper', resolveLiveTableLabel(db, 21) === 'G5 + G6 + G7')
  const member = one(`SELECT ${liveTableLabelSql('t')} AS label FROM tables t WHERE t.id = 22`)
  check('member label is its own number (no recursion)', member?.label === 'G6', member?.label)

  // 3. History COALESCE: bill with snapshot shows it, bill without shows table_number
  const anyBill = one(`SELECT b.id, t.table_number FROM bills b JOIN orders o ON b.order_id=o.id JOIN tables t ON o.table_id=t.id ORDER BY b.id DESC LIMIT 1`)
  const before = one(`SELECT COALESCE(b.table_label, t.table_number) AS table_number FROM bills b JOIN orders o ON b.order_id=o.id JOIN tables t ON o.table_id=t.id WHERE b.id=?`, [anyBill.id])
  check('history fallback (no snapshot)', before.table_number === anyBill.table_number, before.table_number)
  db.run('UPDATE bills SET table_label = ? WHERE id = ?', ['G5 + G6', anyBill.id])
  const after = one(`SELECT COALESCE(b.table_label, t.table_number) AS table_number FROM bills b JOIN orders o ON b.order_id=o.id JOIN tables t ON o.table_id=t.id WHERE b.id=?`, [anyBill.id])
  check('history shows snapshot', after.table_number === 'G5 + G6', after.table_number)

  // 4. EOD grouping by label does not error
  const eod = all(`SELECT COALESCE(b.table_label, t.table_number) as table_number, COUNT(b.id) c FROM bills b JOIN orders o ON b.order_id=o.id JOIN tables t ON o.table_id=t.id GROUP BY COALESCE(b.table_label, t.table_number) ORDER BY c DESC LIMIT 3`)
  check('EOD group-by-label query runs', eod.length > 0)

  // 5. Dissolution: after unlink, live label returns to plain number; snapshot survives
  db.run('UPDATE tables SET merged_into = NULL WHERE merged_into = 21')
  check('live label after dissolve', resolveLiveTableLabel(db, 21) === 'G5')
  check('snapshot survives dissolve', one('SELECT table_label FROM bills WHERE id=?', [anyBill.id]).table_label === 'G5 + G6')

  db.close()
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASS')
  process.exit(fails ? 1 : 0)
}
main().catch(e => { console.error('FATAL', e); process.exit(1) })
