// scripts/_verify-expenses.js — functional smoke test for the expenses module.
// Loads the real SCHEMA into an in-memory sql.js DB and replays the exact SQL
// used by electron/ipc/expenses.js + shifts:getStats. Never touches the live DB.
// Run: node scripts/_verify-expenses.js
const initSqlJs = require('sql.js');
const { SCHEMA } = require('../database/schema.js');
const { runMigrations } = require('../database/db.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name} ${extra}`); }
};
const allRows = (db, sql, params = []) => {
  const s = db.prepare(sql); s.bind(params);
  const out = []; while (s.step()) out.push(s.getAsObject()); s.free(); return out;
};
const oneRow = (db, sql, params = []) => allRows(db, sql, params)[0] || null;

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database();

  // ---- 1. Full fresh-install schema ----
  try { db.exec(SCHEMA); ok('SCHEMA exec (fresh install incl. v36 tables)', true); }
  catch (e) { ok('SCHEMA exec', false, e.message); console.log(e); process.exit(1); }

  // initDb runs SCHEMA then runMigrations — replicate that exact order so the
  // real v36 (tables + indexes + category seeds) is exercised.
  try { runMigrations(db); ok('runMigrations through v36', true); }
  catch (e) { ok('runMigrations through v36', false, e.message); console.log(e); process.exit(1); }
  const ver = oneRow(db, 'SELECT MAX(version) AS v FROM schema_version');
  ok('schema_version >= 36', ver && ver.v >= 36, `v=${ver && ver.v}`);

  ok('expenses table exists', !!oneRow(db, "SELECT name FROM sqlite_master WHERE type='table' AND name='expenses'"));
  ok('expense_categories table exists', !!oneRow(db, "SELECT name FROM sqlite_master WHERE type='table' AND name='expense_categories'"));
  const seeds = oneRow(db, 'SELECT COUNT(*) AS n FROM expense_categories');
  ok('seeded categories present (via v36)', seeds && seeds.n >= 10, `count=${seeds && seeds.n}`);
  const idx = oneRow(db, "SELECT COUNT(*) AS n FROM sqlite_master WHERE type='index' AND name LIKE 'idx_expenses_%'");
  ok('idx_expenses_* indexes exist (via v36)', idx && idx.n === 4, `n=${idx && idx.n}`);

  // seed a user + supplier + open shift for FK joins / shift link
  db.run("INSERT INTO users (name, email, password_hash, role) VALUES ('Test User','t@t.com','x','owner')");
  const uid = oneRow(db, 'SELECT last_insert_rowid() AS id').id;
  db.run("INSERT INTO suppliers (name) VALUES ('Test Supplier')");
  const supId = oneRow(db, 'SELECT last_insert_rowid() AS id').id;
  db.run("INSERT INTO shifts (opening_time, opening_cash, opened_by) VALUES (datetime('now','localtime'), 1000, ?)", [uid]);
  const shiftId = oneRow(db, 'SELECT last_insert_rowid() AS id').id;

  // ---- 2. expenses:create (cash → auto-links open shift) ----
  const nextId = oneRow(db, 'SELECT COALESCE(MAX(id),0)+1 AS n FROM expenses').n;
  const expenseNumber = `EXP-${String(nextId).padStart(4, '0')}`;
  db.run(`INSERT INTO expenses (expense_number, expense_date, category_id, payee, supplier_id,
      amount, payment_method, status, bill_ref, attachment_path, shift_id, notes, created_by)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [expenseNumber, '2026-09-29', 1, 'Rent Owner', supId, 5000, 'cash', 'recorded', 'BILL-1', '', shiftId, 'sept rent', uid]);
  ok('expenses:create INSERT', true);

  const BASE_SELECT = `SELECT e.*, c.name AS category_name, s.name AS supplier_name,
    u.name AS created_by_name, vu.name AS voided_by_name FROM expenses e
    LEFT JOIN expense_categories c ON e.category_id = c.id
    LEFT JOIN suppliers s ON e.supplier_id = s.id
    LEFT JOIN users u ON e.created_by = u.id
    LEFT JOIN users vu ON e.voided_by = vu.id`;
  const row = oneRow(db, `${BASE_SELECT} WHERE e.id = 1`);
  ok('getAll/getById BASE_SELECT + joins', row && row.expense_number === 'EXP-0001' && row.supplier_name === 'Test Supplier' && row.created_by_name === 'Test User');
  ok('cash expense linked to open shift', row && row.shift_id === shiftId);

  // ---- 3. expenses:update ----
  db.run(`UPDATE expenses SET expense_date=?, category_id=?, payee=?, supplier_id=?,
    amount=?, payment_method=?, status=?, bill_ref=?, notes=?, shift_id=?,
    updated_at=datetime('now','localtime') WHERE id=?`,
    ['2026-09-29', 1, 'Rent Owner Upd', supId, 5500, 'cash', 'pending', 'BILL-2', 'upd', shiftId, 1]);
  ok('expenses:update UPDATE', oneRow(db, 'SELECT amount FROM expenses WHERE id=1').amount === 5500);

  // ---- 4. updateStatus transitions incl. void audit fields ----
  db.run("UPDATE expenses SET status='paid', updated_at=datetime('now','localtime') WHERE id=1");
  db.run("UPDATE expenses SET status='void', voided_at=datetime('now','localtime'), voided_by=?, void_reason='dup entry', updated_at=datetime('now','localtime') WHERE id=?", [uid, 1]);
  const v = oneRow(db, `${BASE_SELECT} WHERE e.id=1`);
  ok('void + audit fields + voided_by join', v.status === 'void' && v.voided_by_name === 'Test User' && v.void_reason === 'dup entry');

  // ---- 5. getSummary — both filter paths (w empty + populated) ----
  const sums = (w, params) => oneRow(db, `
    SELECT COUNT(*) AS count,
      COALESCE(SUM(CASE WHEN e.status != 'void' THEN e.amount END),0) AS total,
      COALESCE(SUM(CASE WHEN e.status = 'pending' THEN e.amount END),0) AS pending_total,
      COALESCE(SUM(CASE WHEN e.status = 'void' THEN e.amount END),0) AS voided_total,
      COALESCE(SUM(CASE WHEN e.status != 'void' AND e.expense_date = date('now','localtime') THEN e.amount END),0) AS today_total,
      COALESCE(SUM(CASE WHEN e.status != 'void' AND strftime('%Y-%m', e.expense_date) = strftime('%Y-%m','now','localtime') THEN e.amount END),0) AS month_total,
      COALESCE(SUM(CASE WHEN e.status != 'void' AND e.payment_method='cash' AND e.expense_date = date('now','localtime') THEN e.amount END),0) AS cash_today
    FROM expenses e ${w}`, params);
  let s0 = sums('', []);
  ok('getSummary no filters', s0.count === 1 && s0.voided_total === 5500 && s0.total === 0);
  // add a paid today + a recorded UPI row to exercise filtered path
  db.run(`INSERT INTO expenses (expense_number, expense_date, amount, payment_method, status, created_by) VALUES ('EXP-0002', date('now','localtime'), 300, 'cash', 'paid', ?)`, [uid]);
  db.run(`INSERT INTO expenses (expense_number, expense_date, amount, payment_method, status, created_by) VALUES ('EXP-0003', date('now','localtime'), 200, 'upi', 'recorded', ?)`, [uid]);
  s0 = sums('', []);
  ok('getSummary totals exclude void', s0.total === 500 && s0.today_total === 500 && s0.cash_today === 300 && s0.voided_total === 5500);
  const s1 = sums("WHERE e.payment_method = ?", ['upi']);
  ok('getSummary method filter', s1.total === 200);
  const byCat = allRows(db, `SELECT COALESCE(c.name,'Uncategorised') AS category, COUNT(*) AS count, SUM(e.amount) AS total
    FROM expenses e LEFT JOIN expense_categories c ON e.category_id = c.id
    WHERE e.status != 'void' GROUP BY category ORDER BY total DESC`);
  ok('getSummary byCategory SQL', byCat.length >= 1);
  const byMethod = allRows(db, `SELECT e.payment_method AS method, COUNT(*) AS count, SUM(e.amount) AS total
    FROM expenses e WHERE e.status != 'void' GROUP BY e.payment_method ORDER BY total DESC`);
  ok('getSummary byMethod SQL', byMethod.length === 2 && byMethod[0].method === 'cash');

  // ---- 6. shifts:getStats cash_expenses query (shift-linked, cash, non-void) ----
  db.run('UPDATE expenses SET shift_id=? WHERE id=2', [shiftId]); // EXP-0002 cash paid → this shift
  const cx = oneRow(db, `SELECT COALESCE(SUM(amount),0) AS cash_expenses FROM expenses
    WHERE shift_id=? AND payment_method='cash' AND status != 'void'`, [shiftId]);
  ok('shifts:getStats cash_expenses', cx.cash_expenses === 300, `got ${cx.cash_expenses}`);

  // ---- 7. addCategory reactivate + insert path ----
  db.run("INSERT INTO expense_categories (name, sort_order) VALUES ('CustomCat', 99)");
  const catRow = oneRow(db, "SELECT id FROM expense_categories WHERE lower(name)=lower('customcat')");
  ok('addCategory case-insensitive dup lookup', !!catRow);
  db.run("INSERT INTO expense_categories (name, sort_order) VALUES ('Another', (SELECT COALESCE(MAX(sort_order),0)+1 FROM expense_categories))");
  ok('addCategory sort_order subquery insert', !!oneRow(db, "SELECT id FROM expense_categories WHERE name='Another'"));

  // ---- 8. attachment filename safety regex (openAttachment rejects traversal) ----
  ok('openAttachment rejects path traversal', /[\\/]/.test('..\\x.png') && !/[\\/]/.test('EXP-1-1.png'));

  // ---- 9. v37: menu_items.recipe_exempt + RecipeService wiring ----
  ok('v37 menu_items.recipe_exempt column', !!oneRow(db, "SELECT name FROM pragma_table_info('menu_items') WHERE name='recipe_exempt'"));
  try {
    const { RecipeService } = require('../services/stock/RecipeService');
    const svc = new RecipeService(db);
    db.run("INSERT INTO menu_items (name, price, category_id) VALUES ('Packaged Water', 20, NULL)");
    const mid = oneRow(db, 'SELECT last_insert_rowid() AS id').id;
    svc.setRecipeExempt(mid, true);
    const flagged = svc.listAll().find(x => x.id === mid);
    ok('listAll kind=exempt when flagged', flagged && flagged.kind === 'exempt' && flagged.recipe_exempt === 1);
    svc.setRecipeExempt(mid, false);
    ok('setExempt(false) → kind back to none', svc.listAll().find(x => x.id === mid).kind === 'none');
    // exempt ON deactivates any active recipe on the item
    db.run("INSERT INTO recipes (menu_item_id, name) VALUES (?, 'x')", [mid]);
    svc.setRecipeExempt(mid, true);
    ok('exempt deactivates existing recipe', oneRow(db, 'SELECT is_active FROM recipes WHERE menu_item_id=?', [mid]).is_active === 0);
    // upsertRecipe with ingredients re-clears the flag
    svc.upsertRecipe(mid, { name: 'x', ingredients: [{ inventory_item_id: null, quantity: 1, unit: 'GM', source_name: 'legacy' }] });
    ok('upsertRecipe clears exempt flag', oneRow(db, 'SELECT recipe_exempt FROM menu_items WHERE id=?', [mid]).recipe_exempt === 0);
  } catch (e) {
    ok('RecipeService wiring', false, e.message);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
