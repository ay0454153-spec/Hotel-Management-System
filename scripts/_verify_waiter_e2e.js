// scripts/_verify_waiter_e2e.js
// In-memory E2E for the waiter-name chain on a COPY of the live sarovar DB:
//   waiter user → table assign (current_waiter_id + orders.served_by)
//   → order + bill → waiter_name receipt join + reports:waiterTables SQL.
// Never writes back — the file is opened read-only into sql.js memory.

const fs = require('fs');
const init = require('sql.js');

const DB = 'C:/Users/sachR/AppData/Roaming/samindra/clients/sarovar/samindra.db';

const q = (db, sql, params = []) => {
  const s = db.prepare(sql);
  s.bind(params);
  const rows = [];
  while (s.step()) rows.push(s.getAsObject());
  s.free();
  return rows;
};
const one = (db, sql, params = []) => q(db, sql, params)[0] || null;
const hasCol = (db, t, c) => q(db, `SELECT name FROM pragma_table_info('${t}') WHERE name=?`, [c]).length > 0;

let pass = 0, fail = 0;
const check = (name, ok, extra = '') => {
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
};

init().then(S => {
  const db = new S.Database(fs.readFileSync(DB));
  console.log('waiter E2E — in-memory sarovar copy\n');

  // --- schema preconditions ---------------------------------------------
  check('orders.served_by exists', hasCol(db, 'orders', 'served_by'));
  check('tables.current_waiter_id exists', hasCol(db, 'tables', 'current_waiter_id'));
  check('bill_items exists', q(db, "SELECT name FROM sqlite_master WHERE name='bill_items'").length > 0);

  // --- synthetic chain (all in-memory) -----------------------------------
  const u = q(db, `INSERT INTO users (name, email, password_hash, role, is_active)
    VALUES ('E2E Waiter', 'e2e@w.local', 'x', 'waiter', 1) RETURNING id`);
  const wid = u[0].id;

  const t = one(db, `SELECT id, table_number FROM tables LIMIT 1`);
  db.run(`UPDATE tables SET current_waiter_id=? WHERE id=?`, [wid, t.id]);

  const o = q(db, `INSERT INTO orders (table_id, user_id, status, order_type, served_by)
    VALUES (?, 1, 'open', 'dine_in', ?) RETURNING id`, [t.id, wid]);
  const oid = o[0].id;
  const oi = q(db, `INSERT INTO order_items (order_id, menu_item_id, item_name, quantity, unit_price, notes)
    VALUES (?, NULL, 'E2E Peg', 2, 150, '') RETURNING id`, [oid]);
  const b = q(db, `INSERT INTO bills (order_id, bill_number, grand_total, payment_method, paid_at, is_voided, created_by)
    VALUES (?, 'E2E-1', 300, 'cash', datetime('now','localtime'), 0, 1) RETURNING id`, [oid]);
  const bid = b[0].id;
  db.run(`INSERT INTO bill_items (bill_id, order_item_id, item_name_snapshot, quantity, unit_price, line_total)
    VALUES (?, ?, 'E2E Peg', 2, 150, 300)`, [bid, oi[0].id]);

  // --- receipt join (mirrors getBillData) ---------------------------------
  const bill = one(db, `
    SELECT u.name as cashier_name, w.name as waiter_name
    FROM bills b
    LEFT JOIN orders o ON b.order_id = o.id
    LEFT JOIN users u ON b.created_by = u.id
    LEFT JOIN users w ON w.id = o.served_by
    WHERE b.id = ?`, [bid]);
  check('receipt waiter_name = E2E Waiter', bill?.waiter_name === 'E2E Waiter', JSON.stringify(bill));

  // --- reports:waiterTables SQL (exact handler query) ---------------------
  const start = '2000-01-01', end = '2099-12-31';
  const tRows = q(db, `
    SELECT waiter_id, waiter_name, table_id, table_number,
      COUNT(*) as bill_count, COUNT(DISTINCT order_id) as order_count,
      SUM(items_qty) as items_qty, SUM(grand_total) as total_sales
    FROM (
      SELECT b.id as bill_id, o.id as order_id,
        o.served_by as waiter_id, u.name as waiter_name, o.table_id,
        COALESCE(t.table_number, CASE o.order_type WHEN 'delivery' THEN 'DELIVERY' ELSE 'TAKEAWAY' END) as table_number,
        b.grand_total,
        (SELECT COALESCE(SUM(bi.quantity),0) FROM bill_items bi WHERE bi.bill_id = b.id) as items_qty
      FROM bills b
      JOIN orders o ON o.id = b.order_id
      LEFT JOIN users u ON o.served_by = u.id
      LEFT JOIN tables t ON o.table_id = t.id
      WHERE COALESCE(b.is_voided, 0) = 0
        AND o.served_by IS NOT NULL
        AND date(COALESCE(b.paid_at, o.updated_at, o.created_at)) BETWEEN date(?) AND date(?)
    )
    GROUP BY waiter_id, table_id ORDER BY waiter_name, table_number`, [start, end]);
  const mine = tRows.filter(r => r.waiter_id === wid);
  check('waiterTables finds the E2E row', mine.length === 1, JSON.stringify(tRows.slice(-3)));
  if (mine.length === 1) {
    check('waiterTables table_number matches', String(mine[0].table_number) === String(t.table_number));
    check('waiterTables sales = 300', Number(mine[0].total_sales) === 300);
    check('waiterTables items_qty = 2', Number(mine[0].items_qty) === 2);
  }

  // --- orders.getById / getActiveByTable joins ------------------------------
  const oById = one(db, `
    SELECT w.name as waiter_name
    FROM orders o LEFT JOIN users w ON w.id = o.served_by WHERE o.id = ?`, [oid]);
  check('orders.getById waiter_name', oById?.waiter_name === 'E2E Waiter', JSON.stringify(oById));
  const oByT = one(db, `
    SELECT w.name as waiter_name
    FROM orders o LEFT JOIN users w ON w.id = o.served_by
    WHERE o.table_id=? AND o.status IN ('open','held') LIMIT 1`, [t.id]);
  check('orders.getActiveByTable waiter_name', oByT?.waiter_name === 'E2E Waiter', JSON.stringify(oByT));

  // --- getBarHistory join ----------------------------------------------------
  const barH = one(db, `
    SELECT w.name as waiter_name
    FROM bills b JOIN orders o ON b.order_id = o.id
    LEFT JOIN users w ON w.id = o.served_by
    WHERE b.id = ?`, [bid]);
  check('getBarHistory waiter_name', barH?.waiter_name === 'E2E Waiter', JSON.stringify(barH));

  // --- waiterPayments still works ------------------------------------------
  const wp = q(db, `
    SELECT u.id as waiter_id, u.name as waiter_name,
      COUNT(DISTINCT o.id) as order_count,
      COUNT(DISTINCT o.table_id) as tables_served,
      COALESCE(SUM(b.grand_total), 0) as total_sales
    FROM bills b
    JOIN orders o ON o.id = b.order_id
    LEFT JOIN users u ON o.served_by = u.id
    WHERE COALESCE(b.is_voided, 0) = 0 AND o.served_by IS NOT NULL
      AND date(COALESCE(b.paid_at, o.updated_at, o.created_at)) BETWEEN date(?) AND date(?)
    GROUP BY o.served_by`, [start, end]);
  check('waiterPayments sees E2E waiter', wp.some(r => r.waiter_id === wid && Number(r.total_sales) === 300));

  console.log(`\n${pass} pass / ${fail} fail`);
  process.exit(fail ? 1 : 0);
}).catch(e => { console.error(e); process.exit(1); });
