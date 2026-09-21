// scripts/_qa-purchase-lifecycle.js
// Manual-QA data-layer gate: runs the REAL PurchaseService / commitTpPurchases
// against a DISPOSABLE COPY of the live database. Read-only w.r.t. production —
// the live samindra.db is never opened. Prints PASS/FAIL evidence per test.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { getSql, one, all } = require('../tests/db-helpers');
const { PurchaseService } = require('../services/commercial/PurchaseService');
const { commitTpPurchases } = require('../electron/utils/tpCommit');

const DB_COPY = path.join(process.env.APPDATA, 'samindra', 'samindra-qa-copy.db');
const results = [];
function record(name, pass, evidence) {
  results.push({ name, pass, evidence });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}\n      ${evidence}`);
}
const lastId = (db) => one(db, 'SELECT last_insert_rowid() id').id;
const mvFor = (db, pid) =>
  all(db, "SELECT * FROM stock_movements WHERE reference_type='purchase' AND reference_id=?", [pid]);
const item = (db, id) =>
  one(db, 'SELECT store_stock, counter_stock, current_stock FROM inventory_items WHERE id=?', [id]);

function addDraft(db, { supplierId, itemId, qty = 12, rate = 500, inv = 'QA-INV' }) {
  db.run(
    `INSERT INTO purchases (supplier_id, invoice_number, tp_number, tp_date, invoice_date, subtotal, tax_amount, total_amount, status, notes)
     VALUES (?, ?, 'QA-TP', '2026-09-19', '2026-09-19', ?, 0, ?, 'draft', 'QA lifecycle test')`,
    [supplierId, inv, qty * rate, qty * rate]
  );
  const pid = lastId(db);
  db.run(
    `INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount)
     VALUES (?, ?, 'QA Item', ?, 'bottles', ?, 0, ?)`,
    [pid, itemId, qty, rate, qty * rate]
  );
  return pid;
}

(async () => {
  const SQL = await getSql();
  const db = new SQL.Database(fs.readFileSync(DB_COPY));
  const svc = new PurchaseService(db);

  console.log('=== ENV ===');
  console.log(`DB copy : ${DB_COPY}`);
  console.log(`Node    : ${process.version}  Platform: ${os.platform()} ${os.release()}`);
  console.log(`Date    : ${new Date().toISOString()}`);
  console.log(`Schema v: ${one(db, 'SELECT MAX(version) v FROM schema_version').v}`);
  console.log(`Purchases in copy: ${one(db, 'SELECT COUNT(*) c FROM purchases').c}, movements: ${one(db, 'SELECT COUNT(*) c FROM stock_movements').c}\n`);

  // QA fixtures on the copy — tagged names, real tables.
  db.run("INSERT INTO suppliers (name) VALUES ('QA-SUPPLIER-DELETE-ME')");
  const supId = lastId(db);
  db.run(`INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor, bottle_size_ml)
          VALUES ('QA-ITEM-DELETE-ME', 'Whisky', 9, 5, 4, 'bottles', 1, 750)`);
  const itemId = lastId(db);
  const mvBase = one(db, 'SELECT COUNT(*) c FROM stock_movements').c;

  // ---------- T1+T2: create draft → delete draft ----------
  const pid1 = addDraft(db, { supplierId: supId, itemId });
  const draftRow = one(db, 'SELECT status s FROM purchases WHERE id=?', [pid1]);
  record('T1 create draft', draftRow.s === 'draft', `purchase ${pid1} status=${draftRow.s}, listed in purchases`);

  const before = item(db, itemId);
  svc.deletePurchase(pid1);
  const gone = one(db, 'SELECT COUNT(*) c FROM purchases WHERE id=?', [pid1]).c === 0
    && one(db, 'SELECT COUNT(*) c FROM purchase_items WHERE purchase_id=?', [pid1]).c === 0;
  const after = item(db, itemId);
  const mvAfter = one(db, 'SELECT COUNT(*) c FROM stock_movements').c;
  record('T2 delete draft', gone && after.store_stock === 5 && after.counter_stock === 4 && after.current_stock === 9 && mvAfter === mvBase,
    `purchase+items removed=${gone}; store ${before.store_stock}→${after.store_stock}, counter ${after.counter_stock}, current ${after.current_stock}; movements ${mvBase}→${mvAfter}`);

  // ---------- T3: create + confirm ----------
  const pid2 = addDraft(db, { supplierId: supId, itemId, qty: 12 });
  svc.confirmPurchase(pid2);
  const s3 = item(db, itemId);
  const inMv = mvFor(db, pid2).filter(m => m.is_reversal === 0);
  record('T3 confirm purchase',
    one(db, 'SELECT status s FROM purchases WHERE id=?', [pid2]).s === 'confirmed'
    && s3.store_stock === 17 && s3.counter_stock === 4 && s3.current_stock === 9 && inMv.length === 1,
    `store 5→${s3.store_stock} (+12), counter ${s3.counter_stock}, current ${s3.current_stock}; IN movement id=${inMv[0]?.id} qty=${inMv[0]?.quantity}`);

  // ---------- T4+T5: cancel + reversal metadata ----------
  svc.cancelConfirmedPurchase(pid2);
  const s4 = item(db, itemId);
  const mv = mvFor(db, pid2);
  const orig = mv.filter(m => m.is_reversal === 0);
  const rev = mv.filter(m => m.is_reversal === 1);
  record('T4 cancel confirmed',
    one(db, 'SELECT status s FROM purchases WHERE id=?', [pid2]).s === 'cancelled' && s4.store_stock === 5 && s4.counter_stock === 4 && s4.current_stock === 9,
    `status=cancelled; store 17→${s4.store_stock}, counter ${s4.counter_stock}, current ${s4.current_stock}`);
  record('T5 reversal movement',
    orig.length === 1 && rev.length === 1 && rev[0].related_movement_id === orig[0].id && !!rev[0].reversal_group_id && rev[0].movement_type === 'out' && rev[0].quantity === 12,
    `original IN id=${orig[0]?.id} intact; reversal id=${rev[0]?.id} type=${rev[0]?.movement_type} is_reversal=${rev[0]?.is_reversal} related=${rev[0]?.related_movement_id} group=${rev[0]?.reversal_group_id}`);

  // ---------- T6: double cancel ----------
  let t6err = null;
  try { svc.cancelConfirmedPurchase(pid2); } catch (e) { t6err = e.message; }
  const revCount2 = mvFor(db, pid2).filter(m => m.is_reversal === 1).length;
  record('T6 double cancel', !!t6err && revCount2 === 1 && item(db, itemId).store_stock === 5,
    `2nd cancel threw "${t6err}"; reversals=${revCount2}; store=${item(db, itemId).store_stock}`);

  // ---------- T7: delete confirmed ----------
  const pid3 = addDraft(db, { supplierId: supId, itemId, qty: 6 });
  svc.confirmPurchase(pid3);
  let t7err = null;
  try { svc.deletePurchase(pid3); } catch (e) { t7err = e.message; }
  record('T7 delete confirmed', !!t7err && /cannot be deleted/i.test(t7err)
    && one(db, 'SELECT status s FROM purchases WHERE id=?', [pid3]).s === 'confirmed',
    `threw "${t7err}"; purchase remains confirmed; store=${item(db, itemId).store_stock}`);

  // ---------- T8: delete cancelled ----------
  let t8err = null;
  try { svc.deletePurchase(pid2); } catch (e) { t8err = e.message; }
  record('T8 delete cancelled', !!t8err && /cannot be deleted/i.test(t8err)
    && one(db, 'SELECT status s FROM purchases WHERE id=?', [pid2]).s === 'cancelled',
    `threw "${t8err}"; cancelled purchase + reversal history preserved`);

  // ---------- T9: cancel draft ----------
  const pid4 = addDraft(db, { supplierId: supId, itemId });
  let t9err = null;
  try { svc.cancelConfirmedPurchase(pid4); } catch (e) { t9err = e.message; }
  record('T9 cancel draft', !!t9err && one(db, 'SELECT status s FROM purchases WHERE id=?', [pid4]).s === 'draft'
    && mvFor(db, pid4).length === 0,
    `threw "${t9err}"; draft intact, zero movements`);

  // ---------- T10: insufficient stock cancel — atomic ----------
  const pid5 = addDraft(db, { supplierId: supId, itemId, qty: 12 });
  svc.confirmPurchase(pid5); // store now 5+6+12=23 → wait, pid3 added 6: store=11, +12=23
  db.run('UPDATE inventory_items SET store_stock=3 WHERE id=?', [itemId]); // simulate consumption
  let t10err = null;
  try { svc.cancelConfirmedPurchase(pid5); } catch (e) { t10err = e.message; }
  const s10 = item(db, itemId);
  record('T10 insufficient stock cancel',
    !!t10err && /insufficient/i.test(t10err)
    && one(db, 'SELECT status s FROM purchases WHERE id=?', [pid5]).s === 'confirmed'
    && s10.store_stock === 3
    && mvFor(db, pid5).filter(m => m.is_reversal === 1).length === 0,
    `threw "${t10err}"; still confirmed; store=3 unchanged; reversals=0; original IN intact=${mvFor(db, pid5).filter(m => m.is_reversal === 0).length === 1}`);

  // ---------- T11: persistence across save+reopen ----------
  const bytes = db.export();
  const db2 = new SQL.Database(bytes);
  const p2 = one(db2, 'SELECT status s FROM purchases WHERE id=?', [pid2]);
  const p5 = one(db2, 'SELECT status s FROM purchases WHERE id=?', [pid5]);
  const i2 = one(db2, 'SELECT store_stock ss FROM inventory_items WHERE id=?', [itemId]);
  const rev2 = all(db2, "SELECT COUNT(*) c FROM stock_movements WHERE reference_type='purchase' AND reference_id=? AND is_reversal=1", [pid2]);
  record('T11 reload persistence',
    p2.s === 'cancelled' && p5.s === 'confirmed' && i2.ss === 3 && rev2[0].c === 1
    && one(db2, 'SELECT COUNT(*) c FROM purchases WHERE id=?', [pid1]).c === 0,
    `reopened export: pid2=${p2.s}, pid5=${p5.s}, store=${i2.ss}, reversals=${rev2[0].c}, deleted draft absent`);
  db2.close();

  // ---------- T12: TP regression smoke — size_mismatch → create_new with stale match ----------
  const staleItem = one(db, "SELECT id, name, store_stock FROM inventory_items WHERE id != ? ORDER BY id LIMIT 1", [itemId]);
  const staleStoreBefore = staleItem.store_stock;
  const mvBase12 = one(db, 'SELECT COUNT(*) c FROM stock_movements').c;
  const tpRes = commitTpPurchases(db, {
    purchases: [{
      auto_tp_no: 'QA-TP-9001', tp_date: '2026-09-19',
      party_name: 'QA-SUPPLIER-DELETE-ME', supplier_id: supId,
      lines: [{
        item_name: 'QA-NEW-ITEM-DELETE-ME 750ml', quantity: 6, rate: 400,
        bottle_size_ml: 750, case_size: 12, mrp: 450,
        create_new: true,                       // operator chose Create new
        inventory_item_id: null,
        match: { id: staleItem.id, name: staleItem.name },  // STALE preview match — must be ignored
      }],
    }],
  });
  const tpPid = tpRes.created[0].purchase_id;
  const tpLine = one(db, 'SELECT inventory_item_id iid FROM purchase_items WHERE purchase_id=?', [tpPid]);
  const newItem = one(db, "SELECT id, store_stock FROM inventory_items WHERE name='QA-NEW-ITEM-DELETE-ME 750ml'");
  const draftNoStock = one(db, 'SELECT COUNT(*) c FROM stock_movements').c === mvBase12;
  const p1ok = tpLine.iid === newItem.id && tpLine.iid !== staleItem.id && draftNoStock;
  // confirm → stock to NEW item only
  svc.confirmPurchase(tpPid);
  const newItemAfter = one(db, 'SELECT store_stock s FROM inventory_items WHERE id=?', [newItem.id]);
  const staleAfter = one(db, 'SELECT store_stock s FROM inventory_items WHERE id=?', [staleItem.id]);
  record('T12 TP P1 smoke (size_mismatch → create_new + stale match)',
    p1ok && newItemAfter.s === 6 && staleAfter.s === staleStoreBefore,
    `line→new item ${tpLine.iid} (stale ${staleItem.id} ignored); commit added 0 movements; confirm: new item 0→${newItemAfter.s}, stale item ${staleStoreBefore}→${staleAfter.s}`);

  // ---------- summary ----------
  const fails = results.filter(r => !r.pass);
  console.log(`\n=== RESULT: ${results.length - fails.length}/${results.length} PASS${fails.length ? ' — FAILURES: ' + fails.map(f => f.name).join(', ') : ''} ===`);
  db.close();
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error('QA SCRIPT ERROR:', e); process.exit(2); });
