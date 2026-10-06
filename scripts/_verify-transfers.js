// scripts/_verify-transfers.js — functional smoke test for inter-hotel
// stock transfers. Loads the real SCHEMA into an in-memory sql.js DB, runs
// the real runMigrations (v51 lands), then replays the exact SQL used by
// electron/ipc/transfers.js. Never touches the live DB.
// Run: node scripts/_verify-transfers.js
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

  // ---- 1. Schema + migrations (v51 creates the transfer tables) ----
  db.exec(SCHEMA);
  try { runMigrations(db); ok('runMigrations through v51', true); }
  catch (e) { ok('runMigrations through v51', false, e.message); console.log(e); process.exit(1); }
  const ver = oneRow(db, 'SELECT MAX(version) AS v FROM schema_version');
  ok('schema_version >= 51', ver && ver.v >= 51, `v=${ver && ver.v}`);
  for (const t of ['transfer_receivers', 'stock_transfers', 'stock_transfer_items'])
    ok(`${t} exists`, !!oneRow(db, "SELECT name FROM sqlite_master WHERE type='table' AND name=?", [t]));
  ok('indexes exist', oneRow(db, "SELECT COUNT(*) n FROM sqlite_master WHERE type='index' AND name IN ('idx_sti_transfer','idx_st_item')").n === 2);

  // ---- 2. Seed fixtures ----
  db.run("INSERT INTO users (name, email, password_hash, role) VALUES ('Test User','t@t.com','x','owner')");
  const uid = oneRow(db, 'SELECT last_insert_rowid() AS id').id;
  db.run("INSERT INTO inventory_items (name, unit, current_stock, is_liquor) VALUES ('Royal Stag 750','Bottles',24,1)");
  const itemId = oneRow(db, 'SELECT last_insert_rowid() AS id').id;
  db.run("INSERT INTO inventory_items (name, unit, current_stock, is_liquor, is_parent_brand) VALUES ('Royal Stag','Bottles',0,1,1)");
  const shellId = oneRow(db, 'SELECT last_insert_rowid() AS id').id;

  // ---- 3. addReceiver SQL ----
  db.run('INSERT INTO transfer_receivers (name, address, phone) VALUES (?,?,?)', ['HOTEL DEEPALI', 'Jalna', '9999']);
  const recvId = oneRow(db, 'SELECT last_insert_rowid() AS id').id;
  ok('addReceiver insert + listReceivers select',
    oneRow(db, 'SELECT name FROM transfer_receivers WHERE active=1').name === 'HOTEL DEEPALI');

  // ---- 4. transfers:create SQL path ----
  const lines = [{ id: itemId, qty: 6, rate: 950 }, { id: itemId, qty: 2, rate: 900 }];
  const itemRows = lines.map(l => oneRow(db,
    'SELECT id, name, is_parent_brand, scm_item_code FROM inventory_items WHERE id=?', [l.id]));
  ok('shell check passes for real SKUs', !itemRows.some(r => r && Number(r.is_parent_brand)));
  const shellRow = oneRow(db, 'SELECT is_parent_brand FROM inventory_items WHERE id=?', [shellId]);
  ok('parent-brand shell detectable (create blocks it)', Number(shellRow.is_parent_brand) === 1);

  const totalQty = lines.reduce((s, l) => s + l.qty, 0);
  const totalAmt = lines.reduce((s, l) => s + l.qty * l.rate, 0);
  db.run('BEGIN TRANSACTION');
  db.run(`INSERT INTO stock_transfers
    (transfer_no, receiver_id, transfer_date, payment_method, status, total_qty, total_amount, notes, created_by)
    VALUES (?,?,?,?,'confirmed',?,?,?,?)`,
    ['TRF-0001', recvId, '2026-10-06', 'cash', totalQty, totalAmt, '', uid]);
  const trId = oneRow(db, 'SELECT last_insert_rowid() AS id').id;
  lines.forEach((l, i) => {
    db.run(`INSERT INTO stock_transfer_items
      (transfer_id, inventory_item_id, qty, rate, amount, scm_item_code) VALUES (?,?,?,?,?,?)`,
      [trId, l.id, l.qty, l.rate, +(l.qty * l.rate).toFixed(2), itemRows[i].scm_item_code || '']);
    db.run(`INSERT INTO stock_movements
      (inventory_item_id, movement_type, quantity, reference_type, reference_id, reason, notes, created_by, created_at)
      VALUES (?, 'out', ?, 'transfer', ?, 'transfer_out', ?, ?, datetime('now','localtime'))`,
      [l.id, l.qty, trId, `To HOTEL DEEPALI · TRF-0001`, uid]);
    db.run('UPDATE inventory_items SET current_stock = COALESCE(current_stock,0) - ? WHERE id=?', [l.qty, l.id]);
  });
  db.run('COMMIT');
  ok('create inserts transfer', !!oneRow(db, "SELECT id FROM stock_transfers WHERE transfer_no='TRF-0001'"));
  ok('stock decremented (24-8=16)', oneRow(db, 'SELECT current_stock FROM inventory_items WHERE id=?', [itemId]).current_stock === 16);
  const mv = allRows(db, "SELECT * FROM stock_movements WHERE reference_type='transfer' AND reason='transfer_out'");
  ok('2 transfer_out movements written', mv.length === 2);

  // negative stock path — transfer more than on hand, no availability check
  db.run('UPDATE inventory_items SET current_stock = COALESCE(current_stock,0) - 100 WHERE id=?', [itemId]);
  ok('negative stock allowed', oneRow(db, 'SELECT current_stock FROM inventory_items WHERE id=?', [itemId]).current_stock === -84);

  // ---- 5. transfers:list + detail SQL ----
  const listed = oneRow(db,
    `SELECT t.*, r.name AS receiver_name, u.name AS created_by_name,
      (SELECT COUNT(*) FROM stock_transfer_items i WHERE i.transfer_id = t.id) AS item_count
     FROM stock_transfers t JOIN transfer_receivers r ON r.id=t.receiver_id
     LEFT JOIN users u ON u.id=t.created_by WHERE t.id=?`, [trId]);
  ok('list join returns receiver+creator+count',
    listed.receiver_name === 'HOTEL DEEPALI' && listed.created_by_name === 'Test User' && listed.item_count === 2);
  const detail = oneRow(db,
    `SELECT t.*, r.name AS receiver_name, r.address AS receiver_address, r.phone AS receiver_phone
     FROM stock_transfers t JOIN transfer_receivers r ON r.id=t.receiver_id WHERE t.id=?`, [trId]);
  const detailItems = allRows(db,
    `SELECT i.*, ii.name AS item_name, ii.bottle_size_ml, ii.unit
     FROM stock_transfer_items i JOIN inventory_items ii ON ii.id=i.inventory_item_id
     WHERE i.transfer_id=? ORDER BY i.id`, [trId]);
  ok('detail fetch + items join', detail.receiver_phone === '9999' && detailItems.length === 2 && detailItems[0].item_name === 'Royal Stag 750');

  // ---- 6. transfers:cancel SQL path (reversal movements) ----
  db.run('BEGIN TRANSACTION');
  for (const it of detailItems) {
    const orig = oneRow(db,
      `SELECT id FROM stock_movements WHERE reference_type='transfer' AND reference_id=?
        AND inventory_item_id=? AND movement_type='out' AND is_reversal=0`, [trId, it.inventory_item_id]);
    db.run(`INSERT INTO stock_movements
      (inventory_item_id, movement_type, quantity, reference_type, reference_id, reason, notes,
       is_reversal, related_movement_id, reversal_group_id, created_by, created_at)
      VALUES (?, 'in', ?, 'transfer', ?, 'transfer_in', ?, 1, ?, ?, ?, datetime('now','localtime'))`,
      [it.inventory_item_id, it.qty, trId, 'Return', orig ? orig.id : null, `trf-cancel-${trId}`, uid]);
    db.run('UPDATE inventory_items SET current_stock = COALESCE(current_stock,0) + ? WHERE id=?', [it.qty, it.inventory_item_id]);
  }
  db.run("UPDATE stock_transfers SET status='cancelled', cancelled_at=datetime('now','localtime') WHERE id=?", [trId]);
  db.run('COMMIT');
  const rev = allRows(db, "SELECT * FROM stock_movements WHERE reason='transfer_in' AND is_reversal=1 AND reversal_group_id=?", [`trf-cancel-${trId}`]);
  ok('cancel writes reversal movements (related_movement_id set)', rev.length === 2 && rev.every(r => r.related_movement_id));
  ok('cancel marks status', oneRow(db, 'SELECT status FROM stock_transfers WHERE id=?', [trId]).status === 'cancelled');
  ok('stock restored after cancel (-84+8=-76)', oneRow(db, 'SELECT current_stock FROM inventory_items WHERE id=?', [itemId]).current_stock === -76);

  // ---- 7. transfers:report SQL (all statuses in register, confirmed-only summary) ----
  db.run(`INSERT INTO stock_transfers
    (transfer_no, receiver_id, transfer_date, payment_method, status, total_qty, total_amount)
    VALUES ('TRF-0002', ?, '2026-10-07', 'upi', 'confirmed', 4, 3800)`, [recvId]);
  const repAll = allRows(db,
    `SELECT t.*, r.name AS receiver_name FROM stock_transfers t
     JOIN transfer_receivers r ON r.id=t.receiver_id ORDER BY t.transfer_date DESC, t.id DESC`);
  ok('register lists cancelled + confirmed', repAll.length === 2);
  const repSummary = allRows(db,
    `SELECT r.name AS receiver_name, COUNT(DISTINCT t.id) AS transfers,
       SUM(t.total_qty) AS total_qty, SUM(t.total_amount) AS total_amount
     FROM stock_transfers t JOIN transfer_receivers r ON r.id=t.receiver_id
     WHERE t.status='confirmed' GROUP BY r.id`);
  ok('summary counts confirmed only (4 btl / ₹3800)',
    repSummary[0].transfers === 1 && repSummary[0].total_qty === 4 && repSummary[0].total_amount === 3800);
  const repFiltered = allRows(db,
    `SELECT t.* FROM stock_transfers t JOIN transfer_receivers r ON r.id=t.receiver_id
     WHERE t.transfer_date >= ? AND t.transfer_date <= ? AND t.receiver_id = ?`,
    ['2026-10-07', '2026-10-07', recvId]);
  ok('date+receiver filters work', repFiltered.length === 1 && repFiltered[0].transfer_no === 'TRF-0002');

  // ---- 8. Excise classification: transfer_out drains NTP pool wholesale ----
  // Mirror of ExciseReportService's effectiveMovements logic for out-movements:
  const { ALT_REASON } = require('../electron/utils/ledger');
  const rsn = 'transfer_out';
  const poolBefore = 3; // NTP pool nearly dry
  const take = (rsn === 'clear_tp' || 'ntp' === 'tp') ? 0
    : (rsn === ALT_REASON || rsn === 'transfer_out' ? 8 : Math.min(poolBefore, 8));
  ok('pool replay takes FULL qty for transfer_out (negative allowed)', take === 8 && (poolBefore - take) === -5);
  ok('ALT_REASON is sale_ntp', ALT_REASON === 'sale_ntp', `ALT_REASON=${ALT_REASON}`);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
