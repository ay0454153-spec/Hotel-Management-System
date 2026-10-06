// scripts/_verify-transfers-livedb.js — v51 upgrade + transfer round-trip on a
// COPY of the active client's real DB. Reads the file into an in-memory
// sql.js database — the live file is never written.
// Run: node scripts/_verify-transfers-livedb.js
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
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

// Resolve the live DB the same way db.js does — client.json → clients/<key>/.
const appRoot = path.join(process.env.APPDATA, 'samindra');
let dbFile = path.join(appRoot, 'samindra.db');
try {
  const marker = JSON.parse(fs.readFileSync(path.join(appRoot, 'client.json'), 'utf8'));
  const c = path.join(appRoot, 'clients', marker.active, 'samindra.db');
  if (fs.existsSync(c)) dbFile = c;
} catch (_) {}

(async () => {
  ok('live DB found', fs.existsSync(dbFile), dbFile);
  console.log(`  DB: ${dbFile}`);
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(dbFile)); // read-only copy in memory

  const v0 = oneRow(db, 'SELECT MAX(version) AS v FROM schema_version');
  console.log(`  schema_version before: ${v0?.v}`);
  try { runMigrations(db); ok('runMigrations on real DB', true); }
  catch (e) { ok('runMigrations on real DB', false, e.message); process.exit(1); }
  const v1 = oneRow(db, 'SELECT MAX(version) AS v FROM schema_version');
  ok('v51 applied to real DB', v1 && v1.v >= 51, `v=${v1?.v}`);
  for (const t of ['transfer_receivers', 'stock_transfers', 'stock_transfer_items'])
    ok(`${t} created`, !!oneRow(db, "SELECT name FROM sqlite_master WHERE type='table' AND name=?", [t]));

  // Round-trip on a REAL liquor item (non-shell).
  const it = oneRow(db,
    `SELECT id, name, current_stock FROM inventory_items
     WHERE is_liquor = 1 AND COALESCE(is_parent_brand,0) = 0 ORDER BY id LIMIT 1`);
  ok('liquor item found for round-trip', !!it, it && `${it.name} stock=${it.current_stock}`);
  if (!it) { console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0); }

  const uid = oneRow(db, "SELECT id FROM users ORDER BY id LIMIT 1")?.id || null;
  const qty = 3, rate = 950, stockBefore = Number(it.current_stock) || 0;

  db.run('BEGIN TRANSACTION');
  db.run("INSERT INTO transfer_receivers (name, address, phone) VALUES ('QA HOTEL','Test Addr','0000')");
  const recvId = oneRow(db, 'SELECT last_insert_rowid() AS id').id;
  const lastNo = oneRow(db, 'SELECT transfer_no FROM stock_transfers ORDER BY id DESC LIMIT 1');
  const m = lastNo && String(lastNo.transfer_no || '').match(/^TRF-(\d+)$/);
  const no = `TRF-${String((m ? +m[1] : 0) + 1).padStart(4, '0')}`;
  db.run(`INSERT INTO stock_transfers (transfer_no, receiver_id, transfer_date, payment_method, status, total_qty, total_amount, notes, created_by)
    VALUES (?,?,?,?,'confirmed',?,?,?,?)`, [no, recvId, '2026-10-06', 'cash', qty, qty * rate, 'qa', uid]);
  const trId = oneRow(db, 'SELECT last_insert_rowid() AS id').id;
  db.run(`INSERT INTO stock_transfer_items (transfer_id, inventory_item_id, qty, rate, amount, scm_item_code)
    VALUES (?,?,?,?,?,'')`, [trId, it.id, qty, rate, qty * rate]);
  db.run(`INSERT INTO stock_movements (inventory_item_id, movement_type, quantity, reference_type, reference_id, reason, notes, created_by, created_at)
    VALUES (?, 'out', ?, 'transfer', ?, 'transfer_out', ?, ?, datetime('now','localtime'))`,
    [it.id, qty, trId, `To QA HOTEL · ${no}`, uid]);
  db.run('UPDATE inventory_items SET current_stock = COALESCE(current_stock,0) - ? WHERE id = ?', [qty, it.id]);
  db.run('COMMIT');

  const stockAfter = Number(oneRow(db, 'SELECT current_stock FROM inventory_items WHERE id=?', [it.id]).current_stock);
  ok(`create: stock ${stockBefore} → ${stockAfter} (-${qty})`, stockAfter === stockBefore - qty);

  // cancel → reversal
  const orig = oneRow(db, `SELECT id FROM stock_movements WHERE reference_type='transfer' AND reference_id=? AND inventory_item_id=? AND movement_type='out' AND is_reversal=0`, [trId, it.id]);
  db.run('BEGIN TRANSACTION');
  db.run(`INSERT INTO stock_movements (inventory_item_id, movement_type, quantity, reference_type, reference_id, reason, notes, is_reversal, related_movement_id, reversal_group_id, created_by, created_at)
    VALUES (?, 'in', ?, 'transfer', ?, 'transfer_in', ?, 1, ?, ?, ?, datetime('now','localtime'))`,
    [it.id, qty, trId, 'qa-return', orig.id, `trf-cancel-${trId}`, uid]);
  db.run('UPDATE inventory_items SET current_stock = COALESCE(current_stock,0) + ? WHERE id = ?', [qty, it.id]);
  db.run("UPDATE stock_transfers SET status='cancelled', cancelled_at=datetime('now','localtime') WHERE id=?", [trId]);
  db.run('COMMIT');
  const stockFinal = Number(oneRow(db, 'SELECT current_stock FROM inventory_items WHERE id=?', [it.id]).current_stock);
  ok('cancel: stock restored to pre-transfer level', Math.abs(stockFinal - stockBefore) < 0.001, `final=${stockFinal} vs before=${stockBefore}`);

  const rep = allRows(db, `SELECT t.*, r.name AS receiver_name FROM stock_transfers t
    JOIN transfer_receivers r ON r.id=t.receiver_id WHERE t.id=?`, [trId]);
  ok('report row readable (cancelled stays in register)', rep.length === 1 && rep[0].status === 'cancelled');

  console.log(`\n${pass} passed, ${fail} failed — live file untouched (in-memory copy)`);
  process.exit(fail ? 1 : 0);
})();
