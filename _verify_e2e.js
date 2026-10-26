// E2E verify (2026-10-26): v67/v68 write paths on a COPY of the Sarovar DB.
// Replicates the exact SQL the IPC handlers run (staff add+template, template
// post, staff/group summary, payment-method correction, shift stats math).
const fs = require('fs'), path = require('path');
const { getSql, one, all } = require('./tests/db-helpers');

const SRC = 'C:/Users/sachR/AppData/Roaming/samindra/clients/sarovar/samindra.db';
const TMP = path.join(process.env.TEMP, 'hbd-e2e-verify.db');
fs.copyFileSync(SRC, TMP);

let pass = 0, fail = 0;
const t = (name, cond, extra = '') => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, extra); } };

getSql().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(TMP));
  const run = (sql, p = []) => { const s = db.prepare(sql); s.run(p); s.free(); };

  // ── 0. schema ─────────────────────────────────────────────
  const v = one(db, 'SELECT MAX(version) v FROM schema_version').v;
  t('schema_version = 69', v === 69, String(v));
  t('staff_attendance exists', !!one(db, "SELECT name FROM sqlite_master WHERE type='table' AND name='staff_attendance'").name);
  t('staff.pay_type + daily_rate exist', ['pay_type', 'daily_rate'].every(c => all(db, 'PRAGMA table_info(staff)').some(x => x.name === c)));
  t('payment_corrections exists', !!one(db, "SELECT name FROM sqlite_master WHERE type='table' AND name='payment_corrections'").name);
  t('staff exists', !!one(db, "SELECT name FROM sqlite_master WHERE type='table' AND name='staff'").name);
  t('expense_templates exists', !!one(db, "SELECT name FROM sqlite_master WHERE type='table' AND name='expense_templates'").name);
  t('expense_categories.grp exists', all(db, 'PRAGMA table_info(expense_categories)').some(c => c.name === 'grp'));

  // ── 1. staff:add → salary template auto-created ───────────
  run(`INSERT INTO staff (name, role_label, phone, joined_on, monthly_salary) VALUES ('__TESTW__','Waiter','','2026-01-01',12000)`);
  const sid = one(db, 'SELECT last_insert_rowid() id').id;
  const cat = one(db, "SELECT id FROM expense_categories WHERE lower(name) = 'staff salary'")
    || one(db, "SELECT id FROM expense_categories WHERE grp = 'staff' ORDER BY sort_order LIMIT 1");
  run(`INSERT INTO expense_templates (name, category_id, staff_id, payee, amount, recur, day_of_month)
       VALUES ('Salary — __TESTW__', ?, ?, ?, 12000, 'monthly', 1)`, [cat.id, sid, '__TESTW__']);
  const tpl = one(db, 'SELECT * FROM expense_templates WHERE staff_id = ?', [sid]);
  t('staff row created', !!one(db, 'SELECT id FROM staff WHERE id = ?', [sid]));
  t('salary template auto-created', tpl && tpl.amount === 12000 && tpl.recur === 'monthly');

  // ── 2. expenses:templates posted-state (derived EXISTS) ───
  const month = new Date().toLocaleDateString('en-CA').slice(0, 7);
  const due = all(db, `SELECT t.id, EXISTS(
      SELECT 1 FROM expenses e WHERE e.template_id = t.id
        AND strftime('%Y-%m', e.expense_date) = ?) AS posted
    FROM expense_templates t WHERE t.is_active = 1`, [month]);
  t('template due query works (test tpl due)', due.some(d => d.id === tpl.id && !d.posted));

  // ── 3. expenses:postTemplate → real expense row ───────────
  const openShift = one(db, 'SELECT id FROM shifts WHERE closing_time IS NULL ORDER BY id DESC LIMIT 1');
  const openShiftId = openShift?.id || null; // one() returns {} on zero rows — never bind undefined
  const nextId = one(db, 'SELECT COALESCE(MAX(id),0)+1 n FROM expenses').n;
  const expNo = `EXP-${String(nextId).padStart(4, '0')}`;
  run(`INSERT INTO expenses (expense_number, expense_date, category_id, payee, supplier_id, amount,
        payment_method, status, shift_id, staff_id, template_id, notes, created_by)
      VALUES (?, date('now','localtime'), ?, ?, NULL, 12000, 'cash', 'paid', ?, ?, ?, 'test', NULL)`,
      [expNo, cat.id, '__TESTW__', openShiftId, sid, tpl.id]);
  const posted = one(db, 'SELECT * FROM expenses WHERE expense_number = ?', [expNo]);
  t('template posted → expense w/ staff+template links', posted && posted.staff_id === sid && posted.template_id === tpl.id);
  t('posted flag flips to posted', !!one(db, `SELECT 1 x FROM expenses e WHERE e.template_id = ? AND strftime('%Y-%m', e.expense_date)=?`, [tpl.id, month]));

  // ── 4. getSummary byStaff / byGroup ───────────────────────
  const byStaff = all(db, `SELECT st.name, SUM(e.amount) total FROM expenses e
    LEFT JOIN staff st ON e.staff_id = st.id WHERE e.status != 'void' AND e.staff_id IS NOT NULL GROUP BY e.staff_id`);
  t('byStaff includes test staff at 12000', byStaff.some(r => r.name === '__TESTW__' && r.total === 12000));
  const byGroup = all(db, `SELECT c.grp, SUM(e.amount) total FROM expenses e
    LEFT JOIN expense_categories c ON e.category_id = c.id WHERE e.status != 'void' GROUP BY c.grp`);
  t('byGroup returns grouped totals', byGroup.length > 0);

  // ── 5. billing:updatePaymentMethod on a real bill ─────────
  console.log('  INFO bills:', one(db, 'SELECT COUNT(*) n FROM bills').n,
    '| with payment rows:', one(db, 'SELECT COUNT(DISTINCT bill_id) n FROM payments').n);
  // Handler semantics: correctable = non-void, non-khata-pending, ≤1 ledger
  // method (a bill with ZERO payment rows still gets a bill-level correction).
  const bill = one(db, `SELECT b.id, b.bill_number, b.payment_method, b.grand_total, b.khata_status, b.is_voided,
      (SELECT COUNT(DISTINCT method) FROM payments p WHERE p.bill_id = b.id AND p.status IN ('completed','refunded')) AS methods
    FROM bills b
    WHERE COALESCE(b.is_voided,0)=0 AND COALESCE(b.khata_status,'') != 'pending'
      AND (SELECT COUNT(DISTINCT method) FROM payments p WHERE p.bill_id = b.id AND p.status IN ('completed','refunded')) <= 1
    ORDER BY b.id DESC LIMIT 1`);
  console.log('  INFO picked bill:', JSON.stringify(bill));
  if (bill && bill.id) {
    const oldM = bill.payment_method;
    const newM = oldM === 'cash' ? 'card' : 'cash';
    db.run('BEGIN TRANSACTION');
    run('UPDATE bills SET payment_method = ? WHERE id = ?', [newM, bill.id]);
    run("UPDATE payments SET method = ? WHERE bill_id = ? AND status IN ('completed','refunded')", [newM, bill.id]);
    run('INSERT INTO payment_corrections (bill_id, old_method, new_method, amount, corrected_by, reason) VALUES (?,?,?,?,?,?)',
        [bill.id, oldM, newM, bill.grand_total, null, 'e2e']);
    db.run('COMMIT');
    const b2 = one(db, 'SELECT payment_method FROM bills WHERE id = ?', [bill.id]);
    const p2 = all(db, 'SELECT method FROM payments WHERE bill_id = ?', [bill.id]);
    const a2 = one(db, 'SELECT * FROM payment_corrections WHERE bill_id = ?', [bill.id]);
    t('bills.payment_method moved', b2.payment_method === newM, `${oldM}→${b2.payment_method}`);
    t('payments ledger moved (atomic)', p2.every(r => r.method === newM));
    t('payment_corrections audit row written', a2 && a2.old_method === oldM && a2.new_method === newM);
  } else {
    t('found a correctable bill', false, 'no single-method non-khata bill exists');
  }

  // ── 6. guards: khata-pending + voided bills excluded ──────
  const khataBill = one(db, "SELECT id FROM bills WHERE khata_status='pending' LIMIT 1");
  if (khataBill?.id) {
    const kb = one(db, 'SELECT khata_status FROM bills WHERE id = ?', [khataBill.id]);
    t('khata-pending bill detectable (guard data present)', kb.khata_status === 'pending');
  } else {
    console.log('  SKIP khata-pending guard (no pending khata bills on Sarovar)');
  }

  // ── 7. shifts:getStats drawer math (payments ledger source) ──
  if (openShiftId) {
    const sh = one(db, 'SELECT opening_time, opening_cash FROM shifts WHERE id = ?', [openShiftId]);
    const prev = one(db, 'SELECT closing_time FROM shifts WHERE id != ? AND closing_time IS NOT NULL AND closing_time <= ? ORDER BY closing_time DESC LIMIT 1', [openShift.id, sh.opening_time]);
    const wStart = prev?.closing_time || sh.opening_time;
    const wEnd = one(db, "SELECT datetime('now','localtime') t").t;
    const cs = one(db, `SELECT COALESCE(SUM(CASE WHEN p.status='refunded' THEN -p.amount ELSE p.amount END),0) s
      FROM payments p JOIN bills b ON p.bill_id=b.id
      WHERE p.method='cash' AND p.status IN ('completed','refunded') AND p.created_at>=? AND p.created_at<=? AND COALESCE(b.is_voided,0)=0`, [wStart, wEnd]).s;
    const ce = one(db, `SELECT COALESCE(SUM(amount),0) s FROM expenses
      WHERE payment_method='cash' AND status!='void' AND (shift_id=? OR (shift_id IS NULL AND created_at>=? AND created_at<=?))`, [openShift.id, wStart, wEnd]).s;
    const expected = sh.opening_cash + cs - ce;
    console.log(`  INFO open shift #${openShift.id}: float ${sh.opening_cash} + cash ${cs} − out ${ce} = drawer ${expected}`);
    t('drawer math produces sane number', Number.isFinite(expected));
    t('test expense counted in shift cash-out', ce >= 12000, `cash_out=${ce}`);
  } else {
    console.log('  INFO no open shift — drawer math skipped');
  }

  // ── 7b. NEW GUARDS (2026-10-26 pass) ─────────────────────
  // postTemplate dup guard — same period check must find the just-posted row
  const guardHit = one(db, `SELECT id FROM expenses WHERE template_id = ? AND status != 'void'
    AND strftime('%Y-%m', expense_date) = strftime('%Y-%m','now','localtime')`, [tpl.id]);
  t('postTemplate dup guard catches re-post', !!guardHit);
  // staff:update — salary→0 / deactivate pauses linked templates
  run('UPDATE expense_templates SET is_active = 0 WHERE staff_id = ?', [sid]);
  const paused = one(db, 'SELECT is_active FROM expense_templates WHERE id = ?', [tpl.id]);
  t('staff deactivate pauses salary template', paused.is_active === 0);
  run('UPDATE staff SET is_active = 0 WHERE id = ?', [sid]);
  t('staff deactivation applied', one(db, 'SELECT is_active FROM staff WHERE id = ?', [sid]).is_active === 0);

  // ── 7c. v69 pay modes — daily staff + day marks ───────────
  run(`INSERT INTO staff (name, role_label, pay_type, monthly_salary, daily_rate) VALUES ('__TESTD__','Helper','daily',0,400)`);
  const did = one(db, 'SELECT last_insert_rowid() id').id;
  t('daily staff row w/ pay_type + rate', one(db, 'SELECT pay_type, daily_rate FROM staff WHERE id = ?', [did]).pay_type === 'daily');
  run('INSERT OR IGNORE INTO staff_attendance (staff_id, att_date) VALUES (?, date(\'now\',\'localtime\'))', [did]);
  run('INSERT OR IGNORE INTO staff_attendance (staff_id, att_date) VALUES (?, date(\'now\',\'localtime\'))', [did]);
  t('attendance insert is idempotent (UNIQUE)', one(db, 'SELECT COUNT(*) n FROM staff_attendance WHERE staff_id = ?', [did]).n === 1);
  run('INSERT OR IGNORE INTO staff_attendance (staff_id, att_date) VALUES (?, date(\'now\',\'localtime\',\'-1 day\'))', [did]);
  // staff:list subquery shape — simulate the real columns
  const pd = one(db, `SELECT (SELECT COUNT(*) FROM staff_attendance a WHERE a.staff_id = ?
     AND strftime('%Y-%m', a.att_date) = strftime('%Y-%m','now','localtime')) present_days,
     EXISTS(SELECT 1 FROM staff_attendance a WHERE a.staff_id = ? AND a.att_date = date('now','localtime')) present_today`, [did, did]);
  t('present_days = 2, present_today = 1', pd.present_days === 2 && pd.present_today === 1);
  run("DELETE FROM staff_attendance WHERE staff_id = ? AND att_date = date('now','localtime')", [did]);
  t('unmark deletes the day mark', one(db, "SELECT COUNT(*) n FROM staff_attendance WHERE staff_id = ? AND att_date = date('now','localtime')", [did]).n === 0);
  // earned = rate × days → 400 × 1 remaining day
  const dRate = one(db, 'SELECT daily_rate FROM staff WHERE id = ?', [did]).daily_rate;
  const dDays = one(db, 'SELECT COUNT(*) n FROM staff_attendance WHERE staff_id = ?', [did]).n;
  t('daily earned math = rate × days', dRate * dDays === 400, `${dRate}×${dDays}`);

  // ── 8. BASE_SELECT join (staff columns on expense reads) ──
  const joined = one(db, `SELECT e.expense_number, c.grp AS category_grp, st.name AS staff_name, st.role_label AS staff_role
    FROM expenses e LEFT JOIN expense_categories c ON e.category_id = c.id LEFT JOIN staff st ON e.staff_id = st.id
    WHERE e.expense_number = ?`, [expNo]);
  t('BASE_SELECT joins staff + grp', joined && joined.staff_name === '__TESTW__' && joined.category_grp === 'staff',
    JSON.stringify(joined));

  db.close();
  fs.unlinkSync(TMP);
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}).catch(e => { console.log('HARNESS FAIL', e.message); process.exit(1); });
