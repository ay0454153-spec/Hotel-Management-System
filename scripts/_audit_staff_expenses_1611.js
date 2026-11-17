// Audit staff + expense tables in the Sarovar client backup (hotelbardost-backup_16-11.db).
// READ-ONLY — answers: how does the client actually record salary/advances?
// Output: scripts/_audit_staff_expenses_1611_out.json
const fs = require('fs');
const initSqlJs = require('sql.js');

const DBP = 'C:\\Users\\sachR\\Downloads\\hotelbardost-backup_16-11.db';
const OUT = require('path').join(__dirname, '_audit_staff_expenses_1611_out.json');

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DBP));
  const q = (sql, p = []) => { const s = db.prepare(sql); s.bind(p); const r = []; while (s.step()) r.push(s.getAsObject()); s.free(); return r; };
  const one = (sql, p = []) => q(sql, p)[0] || null;
  const tables = new Set(q(`SELECT name FROM sqlite_master WHERE type='table'`).map(r => r.name));
  const has = (t) => tables.has(t);

  const out = { meta: {} };
  out.meta.schema_version = one(`SELECT value FROM settings WHERE key='schema_version'`)?.value
    ?? one(`PRAGMA user_version`)?.user_version ?? 'unknown';
  out.meta.restaurant = one(`SELECT value FROM settings WHERE key='restaurant_name'`)?.value;

  // ---- staff ----
  out.staff = has('staff') ? q(`SELECT * FROM staff ORDER BY id`) : 'NO TABLE';
  out.staffAttendance = has('staff_attendance')
    ? { count: one(`SELECT COUNT(*) c FROM staff_attendance`).c,
        rows: q(`SELECT * FROM staff_attendance ORDER BY att_date DESC LIMIT 40`) }
    : 'NO TABLE';

  // ---- expense categories ----
  out.expenseCategories = has('expense_categories') ? q(`SELECT * FROM expense_categories ORDER BY sort_order, id`) : 'NO TABLE';

  // ---- expense templates ----
  out.expenseTemplates = has('expense_templates') ? q(`SELECT * FROM expense_templates ORDER BY id`) : 'NO TABLE';

  // ---- expenses overview ----
  if (has('expenses')) {
    out.expensesTotals = one(`SELECT COUNT(*) total,
      SUM(status='recorded') recorded, SUM(status='pending') pending,
      SUM(status='paid') paid, SUM(status='void') voidd,
      SUM(staff_id IS NOT NULL) staff_linked
      FROM expenses`);
    out.expensesByStatusMethod = q(`SELECT status, payment_method, COUNT(*) n, SUM(amount) amt FROM expenses GROUP BY status, payment_method ORDER BY status, n DESC`);
    out.expensesByCategory = q(`SELECT e.category_id, c.name cat, c.grp, e.status, COUNT(*) n, SUM(e.amount) amt
      FROM expenses e LEFT JOIN expense_categories c ON c.id=e.category_id
      GROUP BY cat, e.status ORDER BY amt DESC NULLS LAST`);
    // every staff-linked / staff-group row — the real ledger the client keeps
    out.staffExpenseRows = q(`SELECT e.id, e.expense_number, e.expense_date, e.paid_date,
        e.category_id, c.name category, c.grp, e.payee, e.staff_id, st.name staff_name,
        e.amount, e.payment_method, e.status, e.bill_ref, e.txn_ref, e.notes,
        e.template_id, e.created_by, e.created_at
      FROM expenses e
      LEFT JOIN expense_categories c ON c.id=e.category_id
      LEFT JOIN staff st ON st.id=e.staff_id
      WHERE e.staff_id IS NOT NULL OR c.grp='staff' OR c.name LIKE '%salary%' OR c.name LIKE '%advance%'
      ORDER BY e.expense_date, e.id`);
    // recent expenses of any kind — see how the client uses statuses day-to-day
    out.recentExpenses = q(`SELECT e.id, e.expense_number, e.expense_date, e.paid_date,
        c.name category, c.grp, e.payee, e.staff_id, e.amount, e.payment_method, e.status, e.template_id
      FROM expenses e LEFT JOIN expense_categories c ON c.id=e.category_id
      ORDER BY e.id DESC LIMIT 60`);
    out.expensesDateRange = one(`SELECT MIN(expense_date) first, MAX(expense_date) last FROM expenses`);
  } else {
    out.expensesTotals = 'NO expenses TABLE';
  }

  // ---- users (who records) ----
  out.users = has('users') ? q(`SELECT id, name, role, is_active FROM users ORDER BY id`) : 'NO TABLE';

  // ---- relevant settings ----
  out.salarySettings = q(`SELECT key, value FROM settings WHERE key LIKE '%salar%' OR key LIKE '%staff%' OR key LIKE '%pay%'`);

  fs.writeFileSync(OUT, JSON.stringify(out, null, 2));

  // ---- console summary ----
  console.log('DB:', DBP);
  console.log('schema:', out.meta.schema_version, '| restaurant:', out.meta.restaurant);
  console.log('staff rows:', Array.isArray(out.staff) ? out.staff.length : out.staff);
  console.log('attendance marks:', out.staffAttendance?.count ?? out.staffAttendance);
  console.log('expenses:', JSON.stringify(out.expensesTotals));
  console.log('staff-linked/staff-grp expense rows:', Array.isArray(out.staffExpenseRows) ? out.staffExpenseRows.length : 0);
  console.log('templates:', Array.isArray(out.expenseTemplates) ? out.expenseTemplates.length : out.expenseTemplates);
  console.log('\nwrote', OUT);
})().catch(e => { console.error(e); process.exit(1); });
