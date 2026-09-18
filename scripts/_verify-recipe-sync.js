// Verify recipe→stock sync end-to-end on a COPY of the prod DB.
// Bills a recipe-linked food item and checks store_stock + movements.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { BillingTransactionService } = require('../services/commercial/BillingTransactionService');

const SRC = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'samindra.db');
const TMP = path.join(os.tmpdir(), 'hbd-recipe-verify.db');

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  fs.copyFileSync(SRC, TMP);
  const db = new SQL.Database(fs.readFileSync(TMP));
  const all = (s, p) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };
  const one = (s, p) => { const v = all(s, p); return v.length ? v[0] : null; };

  // Pick a recipe-linked food menu item
  const item = one(`SELECT r.menu_item_id, m.name, m.price FROM recipes r
                    JOIN menu_items m ON m.id = r.menu_item_id
                    WHERE r.is_active = 1 AND m.is_available = 1 LIMIT 1`);
  console.log('test item:', JSON.stringify(item));
  const [menuItemId, name, price] = item;

  // Its ingredients + stock before
  const ings = all(`SELECT ri.inventory_item_id, ri.quantity, ri.unit, ii.name, ii.store_stock, ii.consumption_unit
                    FROM recipe_ingredients ri JOIN recipes r ON r.id = ri.recipe_id
                    LEFT JOIN inventory_items ii ON ii.id = ri.inventory_item_id
                    WHERE r.menu_item_id = ?`, [menuItemId]);
  console.log('ingredients:', JSON.stringify(ings));

  // Give ingredients stock so consumption succeeds
  ings.forEach(i => { if (i[0]) db.run('UPDATE inventory_items SET store_stock = 10000, current_stock = 10000 WHERE id = ?', [i[0]]); });
  const before = {};
  ings.forEach(i => { if (i[0]) before[i[0]] = one('SELECT store_stock FROM inventory_items WHERE id=?', [i[0]])[0]; });

  // Order + bill
  db.run("INSERT OR REPLACE INTO tables (id, table_number, floor_name, status) VALUES (999, 'T999', 'G', 'occupied')");
  db.run("INSERT INTO orders (table_id, user_id, status) VALUES (999, 1, 'open')");
  const orderId = one('SELECT last_insert_rowid()')[0];

  const svc = new BillingTransactionService(db);
  const result = svc.generateBill({
    order_id: orderId, tableId: 999, userId: 1,
    items: [{ menu_item_id: menuItemId, name, quantity: 2, unit_price: price || 100, is_liquor: false, inventory_item_id: null, peg_size_ml: null }],
    totals: { subtotal: 200, food_subtotal: 200, liquor_subtotal: 0, gst_percent: 0, gst_amount: 0, food_gst_percent: 0, food_gst_amount: 0, liquor_excise_percent: 0, liquor_excise_amount: 0, discount_type: 'none', discount_value: 0, discount_amount: 0, grand_total: 200 },
    paymentMethod: 'cash', createdBy: 1, idempotencyKey: 'recipe-verify-1'
  });
  console.log('bill:', JSON.stringify(result));

  // Check stock after
  console.log('\n=== STOCK DELTAS (2 servings) ===');
  let ok = true;
  ings.forEach(i => {
    if (!i[0]) { console.log(`  ${i[3]} (unmatched, skipped)`); return; }
    const after = one('SELECT store_stock FROM inventory_items WHERE id=?', [i[0]])[0];
    const delta = before[i[0]] - after;
    console.log(`  ${i[3]}: ${before[i[0]]} -> ${after} (delta ${delta} ${i[5] || i[2]})`);
    if (delta <= 0) ok = false;
  });

  console.log('\n=== stock_movements for this bill ===');
  all('SELECT id, inventory_item_id, quantity, movement_type, reference_type, reference_id FROM stock_movements WHERE reference_id = ? ORDER BY id DESC LIMIT 10', [result.billId])
    .forEach(r => console.log(' ', JSON.stringify(r)));

  console.log('\n=== bill_items consumed marker ===');
  all('SELECT id, menu_item_id, consumed_quantity, consumption_movement_id FROM bill_items WHERE bill_id = ?', [result.billId])
    .forEach(r => console.log(' ', JSON.stringify(r)));

  console.log('\nRESULT:', ok ? 'PASS — kitchen stock deducted in real time' : 'FAIL — no deduction');
  db.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
