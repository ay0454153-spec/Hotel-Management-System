// scripts/_verify_kitchen_flow.js — kitchen buy + v98 migration verification.
// Loads the LIVE sarovar DB into memory (file is never written back), runs
// the real runMigrations (v98 applied in memory), then replays the exact SQL
// path of purchases:kitchenBuy — purchase + confirm (stock in) + linked
// expense. Run: node scripts/_verify_kitchen_flow.js
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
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

const DBP = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DBP)); // in-memory copy — live file untouched

  // ---- pre-migration snapshot ----
  const preVer = oneRow(db, 'SELECT MAX(version) AS v FROM schema_version');
  const preRecipes = oneRow(db, 'SELECT COUNT(*) AS n FROM recipes WHERE is_active=1');
  const preBottleJunk = oneRow(db, 'SELECT COUNT(*) AS n FROM inventory_items WHERE COALESCE(is_liquor,0)=0 AND bottle_size_ml IS NOT NULL');
  console.log(`pre: schema v${preVer.v}, ${preRecipes.n} active recipes, ${preBottleJunk.n} non-liquor bottle_size_ml junk`);

  // ---- real migrations ----
  try { runMigrations(db); ok('runMigrations clean through v98', true); }
  catch (e) { ok('runMigrations', false, e.message); process.exit(1); }
  const ver = oneRow(db, 'SELECT MAX(version) AS v FROM schema_version');
  ok('schema_version = 98', ver && ver.v === 98, `v=${ver && ver.v}`);

  // ---- v98 assertions ----
  ok('expenses.purchase_id exists',
    db.exec('PRAGMA table_info(expenses)')[0].values.some(r => r[1] === 'purchase_id'));

  for (const cat of ['Kitchen Provisions', 'Meat & Fish', 'Vegetables & Fruits', 'Grocery & Dry Goods', 'Dairy & Eggs']) {
    const c = oneRow(db, "SELECT id, grp FROM expense_categories WHERE name = ?", [cat]);
    ok(`expense cat "${cat}" (grp=kitchen)`, !!c && c.grp === 'kitchen');
  }

  const postRecipes = oneRow(db, 'SELECT COUNT(*) AS n FROM recipes WHERE is_active=1');
  ok('self-referencing recipes deleted', postRecipes.n === 0, `active=${postRecipes.n} (was ${preRecipes.n})`);
  const postBottle = oneRow(db, 'SELECT COUNT(*) AS n FROM inventory_items WHERE COALESCE(is_liquor,0)=0 AND bottle_size_ml IS NOT NULL');
  ok('non-liquor bottle_size_ml cleared', postBottle.n === 0, `left=${postBottle.n}`);

  // ---- dish_link flag (inventory:getAll kitchen view) ----
  const shadows = oneRow(db, `SELECT COUNT(*) AS n FROM inventory_items ii
    WHERE ii.is_liquor = 0 AND EXISTS (
      SELECT 1 FROM menu_items m JOIN categories c ON c.id = m.category_id
      WHERE m.inventory_item_id = ii.id AND COALESCE(c.item_type,'kitchen') <> 'bar')`);
  ok('dish shadows detectable (menu-linked food rows)', shadows.n === 216, `n=${shadows.n}`);
  const realStock = oneRow(db, `SELECT COUNT(*) AS n FROM inventory_items ii
    WHERE ii.is_liquor = 0 AND NOT EXISTS (
      SELECT 1 FROM menu_items m JOIN categories c ON c.id = m.category_id
      WHERE m.inventory_item_id = ii.id AND COALESCE(c.item_type,'kitchen') <> 'bar')`);
  console.log(`  info: visible kitchen stock rows = ${realStock.n} (packaged goods + future raw materials)`);

  // ---- replay purchases:kitchenBuy path ----
  const { PurchaseService } = require('../services/commercial/PurchaseService');
  const { insertExpense } = require('../electron/ipc/expenses.js');

  db.run("INSERT INTO inventory_items (name, category, unit, store_stock, current_stock, cost_per_unit, is_liquor) VALUES ('__test Chicken','Meat & Fish','Kg',0,0,0,0)");
  const chickenId = oneRow(db, 'SELECT last_insert_rowid() AS id').id;
  db.run("INSERT INTO inventory_items (name, category, unit, store_stock, current_stock, cost_per_unit, is_liquor) VALUES ('__test Mutton','Meat & Fish','Kg',0,0,0,0)");
  const muttonId = oneRow(db, 'SELECT last_insert_rowid() AS id').id;

  const lines = [
    { inventory_item_id: chickenId, item_name: '__test Chicken', quantity: 5, amount: 1200 },
    { inventory_item_id: muttonId, item_name: '__test Mutton', quantity: 2, amount: 1600 },
  ];
  const total = 2800;
  const dateStr = '2026-11-05';
  let purchaseId = null, expNum = '';
  db.run('BEGIN');
  db._inTx = true;
  try {
    db.run(`INSERT INTO purchases (supplier_id, invoice_number, tp_number, tp_date, invoice_date, due_date,
        subtotal, tax_amount, total_amount, status, notes, created_by)
      VALUES (NULL,'','','',?,'',?,0,?,'draft','Kitchen buy — test',NULL)`,
      [dateStr, total, total]);
    purchaseId = oneRow(db, 'SELECT last_insert_rowid() AS id').id;
    db.run('UPDATE purchases SET invoice_number = ? WHERE id = ?', [`KB-${purchaseId}`, purchaseId]);

    const hasOrd = db.exec('PRAGMA table_info(purchase_items)')[0].values.some(r => r[1] === 'ordered_qty');
    for (const l of lines) {
      const inv = oneRow(db, 'SELECT unit FROM inventory_items WHERE id = ?', [l.inventory_item_id]);
      const rate = Math.round((l.amount / l.quantity) * 10000) / 10000;
      if (hasOrd) {
        db.run('INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount, ordered_qty) VALUES (?,?,?,?,?,?,0,?,?)',
          [purchaseId, l.inventory_item_id, l.item_name, l.quantity, inv.unit, rate, l.amount, l.quantity]);
      } else {
        db.run('INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount) VALUES (?,?,?,?,?,?,0,?)',
          [purchaseId, l.inventory_item_id, l.item_name, l.quantity, inv.unit, rate, l.amount]);
      }
    }

    new PurchaseService(db).confirmPurchase(purchaseId);

    const catId = oneRow(db, "SELECT id FROM expense_categories WHERE lower(name)='kitchen provisions'").id;
    const exp = insertExpense(db, {
      expense_date: dateStr, category_id: catId, payee: 'Bazaar',
      amount: total, payment_method: 'cash', status: 'paid',
      bill_ref: `KB-${purchaseId}`, notes: 'Kitchen buy · test',
      purchase_id: purchaseId, created_by: null,
    });
    expNum = exp.expenseNumber;
    db.run('COMMIT'); db._inTx = false;
  } catch (e) {
    try { db.run('ROLLBACK'); } catch (_) {}
    db._inTx = false;
    ok('kitchenBuy transaction', false, e.message);
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(1);
  }
  ok('kitchenBuy transaction commits', !!purchaseId);

  const chkStock = oneRow(db, 'SELECT store_stock, current_stock, cost_per_unit FROM inventory_items WHERE id=?', [chickenId]);
  ok('chicken store_stock +5', chkStock && Number(chkStock.store_stock) === 5, `stock=${chkStock && chkStock.store_stock}`);
  ok('chicken cost_per_unit = last rate (240)', chkStock && Math.abs(Number(chkStock.cost_per_unit) - 240) < 0.001, `cost=${chkStock && chkStock.cost_per_unit}`);
  const movs = oneRow(db, `SELECT COUNT(*) AS n FROM stock_movements WHERE reference_type='purchase' AND reference_id=?`, [purchaseId]);
  ok('2 IN movements written', movs && movs.n === 2, `n=${movs && movs.n}`);
  const pur = oneRow(db, 'SELECT status, invoice_number, total_amount FROM purchases WHERE id=?', [purchaseId]);
  ok('purchase confirmed + KB-numbered', pur && pur.status === 'confirmed' && pur.invoice_number === `KB-${purchaseId}`, JSON.stringify(pur));
  const exp = oneRow(db, 'SELECT expense_number, amount, status, purchase_id, category_id, payment_method FROM expenses WHERE purchase_id=?', [purchaseId]);
  ok(`expense linked (EXP-#### → purchase ${purchaseId})`,
    exp && exp.purchase_id === purchaseId && exp.amount === total && exp.status === 'paid' && exp.expense_number === expNum,
    JSON.stringify(exp));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
