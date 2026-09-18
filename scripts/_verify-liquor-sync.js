// Verify liquor peg consumption on a COPY of the prod DB.
// Bill a client peg item -> counter_stock should drop by qty*peg/bottle.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { BillingTransactionService } = require('../services/commercial/BillingTransactionService');

const SRC = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'samindra.db');
const TMP = path.join(os.tmpdir(), 'hbd-liquor-verify.db');

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  fs.copyFileSync(SRC, TMP);
  const db = new SQL.Database(fs.readFileSync(TMP));
  const all = (s, p) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };
  const one = (s, p) => { const v = all(s, p); return v.length ? v[0] : null; };

  // pick a client peg item (partial pour, has price)
  const item = one(`SELECT m.id, m.name, m.price, m.peg_size_ml, m.inventory_item_id, i.bottle_size_ml, i.name as rm
                    FROM menu_items m JOIN inventory_items i ON i.id = m.inventory_item_id
                    WHERE m.is_liquor=1 AND m.is_available=1 AND m.import_source='client_liquor'
                      AND m.peg_size_ml < i.bottle_size_ml AND m.price > 0 LIMIT 1`);
  console.log('test item:', JSON.stringify(item));
  const [menuItemId, name, price, pegMl, invId, bottleMl, rmName] = item;

  db.run('UPDATE inventory_items SET counter_stock = 100, store_stock = 0, current_stock = 100 WHERE id = ?', [invId]);
  const before = one('SELECT counter_stock FROM inventory_items WHERE id=?', [invId])[0];

  db.run("INSERT OR REPLACE INTO tables (id, table_number, floor_name, status) VALUES (998, 'T998', 'G', 'occupied')");
  db.run("INSERT INTO orders (table_id, user_id, status) VALUES (998, 1, 'open')");
  const orderId = one('SELECT last_insert_rowid()')[0];

  const svc = new BillingTransactionService(db);
  const qty = 3;
  const result = svc.generateBill({
    order_id: orderId, tableId: 998, userId: 1,
    items: [{ menu_item_id: menuItemId, name, quantity: qty, unit_price: price, is_liquor: true, inventory_item_id: invId, peg_size_ml: pegMl, bottle_size_ml: bottleMl }],
    totals: { subtotal: qty * price, food_subtotal: 0, liquor_subtotal: qty * price, gst_percent: 0, gst_amount: 0, food_gst_percent: 0, food_gst_amount: 0, liquor_excise_percent: 0, liquor_excise_amount: 0, discount_type: 'none', discount_value: 0, discount_amount: 0, grand_total: qty * price },
    paymentMethod: 'cash', createdBy: 1, idempotencyKey: 'liquor-verify-1'
  });
  console.log('bill:', JSON.stringify(result));

  const after = one('SELECT counter_stock FROM inventory_items WHERE id=?', [invId])[0];
  const expected = qty * pegMl / bottleMl;
  const delta = before - after;
  console.log(`\n${rmName}: counter_stock ${before} -> ${after} (delta ${delta} bottles, expected ${expected})`);
  all('SELECT id, inventory_item_id, quantity, movement_type, reference_type FROM stock_movements WHERE reference_id=? ORDER BY id DESC LIMIT 5', [result.billId])
    .forEach(r => console.log('  movement:', JSON.stringify(r)));
  all('SELECT id, consumed_quantity, consumption_movement_id FROM bill_items WHERE bill_id=?', [result.billId])
    .forEach(r => console.log('  bill_item:', JSON.stringify(r)));
  console.log('\nRESULT:', Math.abs(delta - expected) < 0.001 ? 'PASS — peg deducted from counter_stock' : 'FAIL');
  db.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
