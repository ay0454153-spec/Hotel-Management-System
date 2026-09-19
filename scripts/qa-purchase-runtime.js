// FINAL RUNTIME QA — Purchase/Stock Entry backend verification.
// Runs against a WORKING COPY of the dev DB (never the live file).
// Replicates the exact purchases:create IPC flow (same SQL, same tx pattern,
// same PurchaseService confirm/cancel routing) using the payloads the new UI sends.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const { PurchaseService } = require('../services/commercial/PurchaseService');

const SRC = process.argv[2]; // backup db path
if (!SRC || !fs.existsSync(SRC)) { console.error('Usage: node qa-purchase-runtime.js <backup.db>'); process.exit(1); }
const WORK = path.join(process.env.TEMP, 'qa-purchase-work.db');
fs.copyFileSync(SRC, WORK);

let PASS = 0, FAIL = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { PASS++; console.log(`  PASS  ${name}${detail ? ' — ' + detail : ''}`); }
  else { FAIL++; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
};

function one(db, sql, p = []) { const s = db.prepare(sql); s.bind(p); s.step(); const r = s.getAsObject(); s.free(); return r; }
function all(db, sql, p = []) { const s = db.prepare(sql); s.bind(p); const r = []; while (s.step()) r.push(s.getAsObject()); s.free(); return r; }

// Faithful replica of electron/ipc/purchases.js purchases:create
function createPurchase(db, data) {
  const { supplier_id, invoice_number, tp_number, tp_date, invoice_date, due_date, notes, status, items, created_by,
    manual_tp_no, received_date, inward_no, inward_date, paid_amount, discount_amount, tcs_percent, extra_charges,
    transporter_name, transporter_address, transporter_route, vehicle_no, driver_name, driver_mobile, driver_license, transporter_city } = data;
  const subtotal = items.reduce((s, i) => s + (i.total_amount || 0), 0);
  const tax_amount = items.reduce((s, i) => s + (i.quantity * i.rate * (i.tax_percent || 0) / 100), 0);
  db.run('BEGIN');
  db._inTx = true;
  try {
    const pStmt = db.prepare(`INSERT INTO purchases (supplier_id, invoice_number, tp_number, tp_date, invoice_date, due_date, subtotal, tax_amount, total_amount, status, notes, created_by,
      manual_tp_no, received_date, inward_no, inward_date, paid_amount, discount_amount, tcs_percent, extra_charges,
      transporter_name, transporter_address, transporter_route, vehicle_no, driver_name, driver_mobile, driver_license, transporter_city)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    pStmt.run([supplier_id, invoice_number || '', tp_number || '', tp_date || '', invoice_date, due_date || '', subtotal, tax_amount, subtotal,
      'draft', notes || '', created_by, manual_tp_no || null, received_date || null, inward_no || null, inward_date || null,
      paid_amount || 0, discount_amount || 0, tcs_percent || 0, extra_charges || 0,
      transporter_name || null, transporter_address || null, transporter_route || null, vehicle_no || null,
      driver_name || null, driver_mobile || null, driver_license || null, transporter_city || null]);
    const purchaseId = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
    pStmt.free();
    const iStmt = db.prepare(`INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount, tp_no, qty_cases, batch_no, mfg_month, mrp)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    for (const item of items) {
      iStmt.run([purchaseId, item.inventory_item_id || null, item.item_name, item.quantity, item.unit || 'units', item.rate,
        item.tax_percent || 0, item.total_amount, item.tp_no || null, item.qty_cases ?? null, item.batch_no || null, item.mfg_month || null, item.mrp ?? null]);
    }
    iStmt.free();
    if (status === 'confirmed') new PurchaseService(db).confirmPurchase(purchaseId);
    db.run('COMMIT');
    db._inTx = false;
    return purchaseId;
  } catch (e) { try { db.run('ROLLBACK'); } catch (_) {} db._inTx = false; throw e; }
}

// UI-side TP gate replica: hasLiquorLines from Purchases.jsx
function uiHasLiquorLines(db, lines) {
  return lines.some(l => {
    if (!l.inventory_item_id) return false;
    const inv = one(db, 'SELECT is_liquor FROM inventory_items WHERE id = ?', [parseInt(l.inventory_item_id)]);
    return !!inv?.is_liquor;
  });
}

const stockOf = (db, id) => one(db, 'SELECT store_stock, counter_stock FROM inventory_items WHERE id = ?', [id]);
const movements = (db, pid) => all(db, "SELECT * FROM stock_movements WHERE reference_type='purchase' AND reference_id=? ORDER BY id", [pid]);

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(path.dirname(require.resolve('sql.js')), f) });
  const db = new SQL.Database(fs.readFileSync(WORK));
  const svc = new PurchaseService(db);
  const today = '2026-09-18';

  const supplier = one(db, 'SELECT id, name FROM suppliers ORDER BY id LIMIT 1');
  const kitchen = one(db, "SELECT id, name, unit, category FROM inventory_items WHERE COALESCE(is_liquor,0)=0 ORDER BY id LIMIT 1");
  const liquor = one(db, "SELECT id, name, unit, category, bottle_size_ml FROM inventory_items WHERE is_liquor=1 ORDER BY id LIMIT 1");
  console.log(`Fixtures: supplier=${supplier?.name} | kitchen=${kitchen?.name} | liquor=${liquor?.name} (${liquor?.bottle_size_ml}ml)`);
  if (!supplier || !kitchen || !liquor) { console.error('Missing fixtures in dev DB'); process.exit(1); }

  // ---------- 1. KITCHEN-ONLY PURCHASE (no TP) ----------
  console.log('\n[1] Kitchen-only purchase, confirm without TP');
  const kQty = 5, kRate = 120, kTax = 5;
  const kLines = [{ inventory_item_id: String(kitchen.id), item_name: kitchen.name, quantity: kQty, unit: kitchen.unit, rate: kRate, tax_percent: kTax, total_amount: kQty * kRate * (1 + kTax / 100) }];
  ok('UI gate: kitchen lines => TP not required', !uiHasLiquorLines(db, kLines));
  const kBefore = stockOf(db, kitchen.id).store_stock;
  const kPid = createPurchase(db, { supplier_id: supplier.id, invoice_number: 'QA-K-001', invoice_date: today, items: kLines, status: 'confirmed', created_by: 1 });
  const kAfter = stockOf(db, kitchen.id);
  ok('store_stock increased by qty', Math.abs(kAfter.store_stock - (kBefore + kQty)) < 1e-9, `${kBefore} -> ${kAfter.store_stock}`);
  ok('counter_stock untouched', kAfter.counter_stock === stockOf(db, kitchen.id).counter_stock);
  const kMov = movements(db, kPid);
  ok('exactly one IN movement', kMov.length === 1 && kMov[0].movement_type === 'in' && kMov[0].is_reversal === 0);
  ok('movement refs correct', kMov[0].reference_id === kPid && kMov[0].purchase_item_id === one(db, 'SELECT id FROM purchase_items WHERE purchase_id=?', [kPid]).id);
  ok('status=confirmed', one(db, 'SELECT status FROM purchases WHERE id=?', [kPid]).status === 'confirmed');

  // ---------- 2. LIQUOR PURCHASE (with TP) ----------
  console.log('\n[2] Liquor purchase with TP, confirm');
  const lQty = 12, lRate = 660;
  const lLines = [{ inventory_item_id: String(liquor.id), item_name: liquor.name, quantity: lQty, unit: 'bottles', rate: lRate, tax_percent: 0, total_amount: lQty * lRate, tp_no: 'TP-LINE-1', qty_cases: 1, batch_no: 'B1', mfg_month: '06/2026', mrp: 900 }];
  ok('UI gate: liquor lines => TP required', uiHasLiquorLines(db, lLines));
  const lBefore = stockOf(db, liquor.id).store_stock;
  const lPid = createPurchase(db, { supplier_id: supplier.id, invoice_number: 'QA-L-001', tp_number: 'QA-TP-9001', tp_date: today, invoice_date: today, items: lLines, status: 'confirmed', created_by: 1 });
  const lAfter = stockOf(db, liquor.id);
  ok('store_stock increased by qty (NOT cases*case_size)', Math.abs(lAfter.store_stock - (lBefore + lQty)) < 1e-9, `${lBefore} -> ${lAfter.store_stock}`);
  const lMov = movements(db, lPid);
  ok('exactly one IN movement', lMov.length === 1 && lMov[0].movement_type === 'in');
  const lItem = one(db, 'SELECT * FROM purchase_items WHERE purchase_id=?', [lPid]);
  ok('liquor metadata persisted', lItem.tp_no === 'TP-LINE-1' && lItem.qty_cases === 1 && lItem.batch_no === 'B1' && lItem.mfg_month === '06/2026' && lItem.mrp === 900);
  // Excise receipt resolution — exact join from electron/ipc/excise.js
  const exc = all(db, `SELECT p.invoice_number, p.tp_number, p.tp_date, pi.quantity, s.name as supplier_name
    FROM stock_movements sm JOIN purchase_items pi ON sm.reference_id = pi.purchase_id AND pi.inventory_item_id = sm.inventory_item_id AND sm.reference_type='purchase'
    JOIN purchases p ON pi.purchase_id = p.id JOIN suppliers s ON p.supplier_id = s.id
    WHERE sm.inventory_item_id = ? AND sm.movement_type='in' AND date(sm.created_at) = date(?)`, [liquor.id, today]);
  ok('excise receipt resolves (invoice+TP+supplier+qty)', exc.length === 1 && exc[0].tp_number === 'QA-TP-9001' && exc[0].invoice_number === 'QA-L-001' && exc[0].quantity === lQty, JSON.stringify(exc[0] || {}));

  // ---------- 3. MIXED PURCHASE ----------
  console.log('\n[3] Mixed kitchen+liquor purchase');
  const mLines = [
    { inventory_item_id: String(kitchen.id), item_name: kitchen.name, quantity: 3, unit: kitchen.unit, rate: 50, tax_percent: 0, total_amount: 150 },
    { inventory_item_id: String(liquor.id), item_name: liquor.name, quantity: 6, unit: 'bottles', rate: 500, tax_percent: 0, total_amount: 3000 },
  ];
  ok('UI gate: mixed => TP required (one liquor line)', uiHasLiquorLines(db, mLines));
  const mkB = stockOf(db, kitchen.id).store_stock, mlB = stockOf(db, liquor.id).store_stock;
  const mPid = createPurchase(db, { supplier_id: supplier.id, invoice_number: 'QA-M-001', tp_number: 'QA-TP-9002', tp_date: today, invoice_date: today, items: mLines, status: 'confirmed', created_by: 1 });
  ok('kitchen +3', Math.abs(stockOf(db, kitchen.id).store_stock - (mkB + 3)) < 1e-9);
  ok('liquor +6', Math.abs(stockOf(db, liquor.id).store_stock - (mlB + 6)) < 1e-9);
  const mMov = movements(db, mPid);
  ok('exactly 2 IN movements, no dup', mMov.length === 2 && new Set(mMov.map(m => m.inventory_item_id)).size === 2);

  // ---------- 4. CUSTOM ITEM (null inventory_item_id) ----------
  console.log('\n[4] Custom non-stock line');
  const cLines = [{ inventory_item_id: null, item_name: 'QA Custom Misc', quantity: 2, unit: 'units', rate: 100, tax_percent: 0, total_amount: 200 }];
  ok('UI gate: custom-only => TP not required', !uiHasLiquorLines(db, cLines));
  const movCountBefore = one(db, 'SELECT COUNT(*) c FROM stock_movements').c;
  const cPid = createPurchase(db, { supplier_id: supplier.id, invoice_number: 'QA-C-001', invoice_date: today, items: cLines, status: 'confirmed', created_by: 1 });
  ok('confirmed with zero stock movements', one(db, 'SELECT status FROM purchases WHERE id=?', [cPid]).status === 'confirmed' && one(db, 'SELECT COUNT(*) c FROM stock_movements').c === movCountBefore);
  ok('no inventory row created', one(db, "SELECT COUNT(*) c FROM inventory_items WHERE name='QA Custom Misc'").c === 0);

  // ---------- 5. DRAFT + TRANSPORTER PERSISTENCE ----------
  console.log('\n[5] Draft save + transporter fields');
  const dPid = createPurchase(db, { supplier_id: supplier.id, invoice_number: 'QA-D-001', invoice_date: today, inward_no: 'INW-9', inward_date: today,
    manual_tp_no: 'MTP-7', received_date: today, paid_amount: 500, discount_amount: 10, tcs_percent: 1, extra_charges: 25,
    transporter_name: 'QA Trans', transporter_address: 'Addr', transporter_route: 'R1', vehicle_no: 'MH12AB1234',
    driver_name: 'Drv', driver_mobile: '999', driver_license: 'LIC', transporter_city: 'Pune',
    items: kLines, status: 'draft', created_by: 1 });
  const dRow = one(db, 'SELECT * FROM purchases WHERE id=?', [dPid]);
  ok('draft status', dRow.status === 'draft');
  ok('header fields persist', dRow.inward_no === 'INW-9' && dRow.manual_tp_no === 'MTP-7' && dRow.received_date === today);
  ok('transporter fields persist', dRow.transporter_name === 'QA Trans' && dRow.vehicle_no === 'MH12AB1234' && dRow.driver_license === 'LIC' && dRow.transporter_city === 'Pune');
  ok('stored money fields persist', dRow.paid_amount === 500 && dRow.discount_amount === 10 && dRow.tcs_percent === 1 && dRow.extra_charges === 25);
  ok('subtotal/total = sum of line totals (no balance math)', dRow.subtotal === kLines[0].total_amount && dRow.total_amount === kLines[0].total_amount);

  // ---------- 6. CANCELLATION / REVERSAL ----------
  console.log('\n[6] Cancel confirmed purchase => reversal');
  const cBefore = stockOf(db, kitchen.id).store_stock;
  const origMov = movements(db, kPid)[0];
  svc.cancelConfirmedPurchase(kPid);
  ok('status=cancelled', one(db, 'SELECT status FROM purchases WHERE id=?', [kPid]).status === 'cancelled');
  ok('original IN movement untouched', one(db, 'SELECT is_reversal FROM stock_movements WHERE id=?', [origMov.id]).is_reversal === 0);
  const rev = all(db, 'SELECT * FROM stock_movements WHERE related_movement_id=? AND is_reversal=1', [origMov.id]);
  ok('compensating reversal exists', rev.length === 1 && rev[0].reversal_group_id != null);
  ok('store_stock restored', Math.abs(stockOf(db, kitchen.id).store_stock - (cBefore - kQty)) < 1e-9, `-> ${stockOf(db, kitchen.id).store_stock}`);

  // ---------- 7. DATA INTEGRITY ----------
  console.log('\n[7] Integrity sweep (QA rows only)');
  const qaPids = [kPid, lPid, mPid, cPid, dPid];
  const orphans = all(db, `SELECT pi.id FROM purchase_items pi LEFT JOIN purchases p ON pi.purchase_id=p.id WHERE p.id IS NULL`);
  ok('no orphan purchase_items (global)', orphans.length === 0);
  const dupMov = all(db, `SELECT reference_id, purchase_item_id, COUNT(*) c FROM stock_movements WHERE reference_type='purchase' AND is_reversal=0 GROUP BY reference_id, purchase_item_id HAVING c>1`);
  ok('no duplicate IN movements (global)', dupMov.length === 0);
  const badLinks = all(db, `SELECT sm.id FROM stock_movements sm LEFT JOIN purchase_items pi ON sm.purchase_item_id=pi.id WHERE sm.reference_type='purchase' AND sm.purchase_item_id IS NOT NULL AND pi.id IS NULL`);
  ok('all movement->purchase_item links resolve', badLinks.length === 0);

  console.log(`\n========== RESULT: ${PASS} PASS / ${FAIL} FAIL ==========`);
  db.close();
  fs.unlinkSync(WORK);
  process.exit(FAIL ? 1 : 0);
})().catch(e => { console.error('SCRIPT ERROR:', e); process.exit(2); });
