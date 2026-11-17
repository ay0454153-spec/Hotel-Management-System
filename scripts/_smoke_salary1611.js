// Smoke test — new staff-ledger SQL paths against the real client backup.
// sql.js loads the file into memory only; nothing is written back to disk.
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')

const DB = 'C:\\Users\\sachR\\Downloads\\hotelbardost-backup_16-11.db'

async function main() {
  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(DB))
  const q = (sql, p = []) => { const s = db.prepare(sql); s.bind(p); const r = []; while (s.step()) r.push(s.getAsObject()); s.free(); return r }
  const one = (sql, p = []) => q(sql, p)[0]
  let pass = 0, fail = 0
  const check = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  PASS ${name}${extra ? ' — ' + extra : ''}`) } else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`) } }

  console.log(`DB: ${DB}`)

  // 1. salary_day setting write + read (same SQL as staff:setSalaryDay)
  db.run(`INSERT INTO settings (key, value) VALUES ('salary_day', '5')
    ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
  check('salary_day upsert', one(`SELECT value FROM settings WHERE key='salary_day'`)?.value === '5')

  // 2. Template day repair — only staff-linked monthly templates move.
  const before = q(`SELECT day_of_month, COUNT(*) n FROM expense_templates GROUP BY day_of_month`)
  db.run(`UPDATE expense_templates SET day_of_month = 5 WHERE staff_id IS NOT NULL AND recur = 'monthly'`)
  const staffTpls = q(`SELECT COUNT(*) n FROM expense_templates WHERE staff_id IS NOT NULL AND recur='monthly' AND day_of_month != 5`)[0].n
  check('salary templates re-stamped to day 5', staffTpls === 0,
    `${JSON.stringify(before.map(b => b.day_of_month + 'x' + b.n))} → all staff monthly = 5`)
  const nonStaff = q(`SELECT COUNT(*) n FROM expense_templates WHERE staff_id IS NULL`)[0].n
  check('non-staff templates untouched', one(`SELECT COUNT(*) n FROM expense_templates WHERE staff_id IS NULL AND recur='monthly' AND day_of_month = 5`)?.n === 0 || nonStaff === 0)

  // 3. Unlinked staff-group payouts — the relink flow's target set.
  const unlinked = q(`SELECT e.id, e.expense_number, e.payee, e.amount FROM expenses e
    LEFT JOIN expense_categories c ON e.category_id = c.id
    WHERE e.staff_id IS NULL AND c.grp = 'staff' AND e.status != 'void'`)
  check('unlinked staff-group rows found', unlinked.length > 0, unlinked.map(u => `${u.expense_number}:${u.payee || '?'} ₹${u.amount}`).join(', '))

  // 4. linkExpense UPDATE on a real unlinked row — payee preserved, staff_id set.
  if (unlinked[0]) {
    const st = one('SELECT id, name FROM staff LIMIT 1')
    db.run(`UPDATE expenses SET staff_id = ?, payee = CASE WHEN trim(payee) = '' THEN ? ELSE payee END WHERE id = ?`, [st.id, st.name, unlinked[0].id])
    const after = one('SELECT staff_id, payee FROM expenses WHERE id = ?', [unlinked[0].id])
    check('linkExpense sets staff_id, keeps typed payee', after.staff_id === st.id && after.payee === unlinked[0].payee,
      `→ ${st.name}, payee still '${after.payee}'`)
  }

  // 5. Ledger query — the panel's exact filter on a staff with real payouts.
  const top = one(`SELECT e.staff_id, s.name, SUM(e.amount) given, COUNT(*) n
    FROM expenses e JOIN staff s ON e.staff_id = s.id
    WHERE e.status != 'void' GROUP BY e.staff_id ORDER BY given DESC LIMIT 1`)
  if (top) {
    const rows = q(`SELECT e.*, c.name AS category_name, c.grp AS category_grp FROM expenses e
      LEFT JOIN expense_categories c ON e.category_id = c.id
      WHERE e.staff_id = ? AND e.status != 'void' ORDER BY e.expense_date`, [top.staff_id])
    const sal = Number(one('SELECT monthly_salary FROM staff WHERE id = ?', [top.staff_id])?.monthly_salary) || 0
    const due = Math.max(0, sal - rows.reduce((a, e) => a + (Number(e.amount) || 0), 0))
    check(`ledger rows for ${top.name}`, rows.length === top.n,
      `${rows.length} rows, salary ₹${sal}, given ₹${top.given}, to pay ₹${due}`)
  }

  // 6. createSalaryTemplate day source — getSalaryDay SQL.
  check('getSalaryDay returns 5', Number(one(`SELECT value FROM settings WHERE key='salary_day'`)?.value) === 5)

  console.log(`\n${pass} pass · ${fail} fail`)
  db.close()
  process.exit(fail ? 1 : 0)
}
main().catch(e => { console.error(e); process.exit(1) })
