// tests/daily-register.test.js — Daily Bar Register service + migration.
// In-memory sql.js DBs: SCHEMA + phase1 (bill_items/linkage) + phase10 (register).
// Never touches production data.
const { getSql, one, all } = require('./db-helpers');
const { SCHEMA } = require('../database/schema');
const { MIGRATIONS: phase1 } = require('../database/phase1_foundation_migrations');
const { MIGRATIONS: phase10 } = require('../database/phase10_daily_register_migrations');
const svc = require('../services/register/DailyRegisterService');

let SQL;
beforeAll(async () => { SQL = await getSql(); });
const lastId = (db) => db.exec('SELECT last_insert_rowid() AS id')[0].values[0][0];
const D1 = '2026-10-29';
const D2 = '2026-10-30';

function baseDb() {
  const db = new SQL.Database();
  db.run(SCHEMA);
  for (const m of phase1) m.up(db);
  for (const m of phase10) m.up(db);
  // The reduced chain predates dozens of inline db.js migrations (counter_sort
  // etc.) — apply the shared fixture patch for any columns the service reads.
  require('./_fixturePatch').patchFixtureSchema(db);
  // The reduced chain lacks parent-brand columns the service reads — add them.
  try { db.run('ALTER TABLE inventory_items ADD COLUMN is_parent_brand INTEGER NOT NULL DEFAULT 0'); } catch (e) {}
  try { db.run('ALTER TABLE inventory_items ADD COLUMN parent_item_id INTEGER DEFAULT NULL'); } catch (e) {}
  return db;
}

function addLiquor(db, { name = 'MCDOWELL NO.1', cat = 'Whisky', size = 750, stock = 20,
  display = null, caseSize = null, liquor = 1, shell = 0, mrp = 1200 } = {}) {
  db.run(`INSERT INTO inventory_items
    (name, category, is_liquor, bottle_size_ml, current_stock, store_stock, counter_stock, mrp, display_name, case_size, is_parent_brand)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`, [name, cat, liquor, size, stock, stock, 0, mrp, display, caseSize, shell]);
  return lastId(db);
}

function mov(db, itemId, { type = 'out', qty, ref = 'bill', refId = null, billItemId = null,
  reason = null, at = `${D2} 12:00:00`, reversal = 0, related = null } = {}) {
  db.run(`INSERT INTO stock_movements
    (inventory_item_id, movement_type, quantity, reference_type, reference_id, bill_item_id, reason, is_reversal, related_movement_id, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [itemId, type, qty, ref, refId, billItemId, reason, reversal, related, at]);
  return lastId(db);
}

let billSeq = 0;
function billLine(db, { itemId, qty = 2, unitPrice = 200, peg = 60, voided = 0 } = {}) {
  db.run(`INSERT INTO orders (status) VALUES ('billed')`);
  const orderId = lastId(db);
  db.run(`INSERT INTO order_items (order_id, item_name, quantity, unit_price) VALUES (?,?,?,?)`,
    [orderId, 'PEG', qty, unitPrice]);
  const oiId = lastId(db);
  billSeq += 1;
  db.run(`INSERT INTO bills (bill_number, grand_total, is_voided, paid_at) VALUES (?,?,?,datetime('now','localtime'))`,
    [`B-T${billSeq}`, qty * unitPrice, voided]);
  const billId = lastId(db);
  db.run(`INSERT INTO bill_items
    (bill_id, order_item_id, menu_item_id, inventory_item_id, item_name_snapshot, quantity, unit_price, line_total, peg_size_ml)
    VALUES (?,?,NULL,?,?,?,?,?,?)`,
    [billId, oiId, itemId, 'PEG', qty, unitPrice, qty * unitPrice, peg]);
  return lastId(db);
}

function addUser(db, role = 'owner') {
  db.run(`INSERT INTO users (name, email, password_hash, role) VALUES (?,?,?,?)`,
    [`u-${role}`, `${role}@x`, 'x', role]);
  return lastId(db);
}

function configuredDb() {
  const db = baseDb();
  const id = addLiquor(db);
  svc.saveCatalog(db, { itemIds: [id], expectedCount: 1, userId: null });
  return { db, id };
}

describe('migration v90', () => {
  it('creates the three register tables idempotently', () => {
    const db = baseDb();
    for (const m of phase10) m.up(db); // second run must not throw
    for (const t of ['daily_register_items', 'daily_stock_verifications', 'daily_register_reports']) {
      expect(one(db, `SELECT name FROM sqlite_master WHERE type='table' AND name=?`, [t]).name).toBe(t);
    }
  });
});

describe('catalogue', () => {
  it('empty catalogue → setup_required with suggested count', () => {
    const db = baseDb();
    addLiquor(db); addLiquor(db, { name: 'OLD MONK', cat: 'Rum' });
    const rep = svc.getReport(db, D2);
    expect(rep.status).toBe('setup_required');
    expect(rep.suggested_count).toBe(2);
  });

  it('saveCatalog rejects empty, dupes, non-liquor and parent shells', () => {
    const db = baseDb();
    const ok = addLiquor(db);
    const food = addLiquor(db, { name: 'PANEER', liquor: 0 });
    const shell = addLiquor(db, { name: 'SHELL', shell: 1 });
    expect(svc.saveCatalog(db, { itemIds: [] }).success).toBe(false);
    expect(svc.saveCatalog(db, { itemIds: [ok, ok] }).success).toBe(false);
    expect(svc.saveCatalog(db, { itemIds: [food] }).success).toBe(false);
    expect(svc.saveCatalog(db, { itemIds: [shell] }).success).toBe(false);
    expect(svc.saveCatalog(db, { itemIds: [ok], expectedCount: 5 }).success).toBe(true);
    expect(one(db, `SELECT value FROM settings WHERE key='daily_register_expected_count'`).value).toBe('5');
  });

  it('suggestCatalog preselects items with stock/movements', () => {
    const db = baseDb();
    const a = addLiquor(db, { name: 'A', stock: 5 });
    const b = addLiquor(db, { name: 'B', stock: 0 });
    const s = svc.suggestCatalog(db);
    const pa = s.items.find((i) => i.item_id === a);
    const pb = s.items.find((i) => i.item_id === b);
    expect(pa.preselected).toBe(true);
    expect(pb.preselected).toBe(false);
  });
});

describe('day buckets + physical math', () => {
  it('in/out classify; transfers and adjustments stay out of the columns', () => {
    const { db, id } = configuredDb();
    mov(db, id, { type: 'in', qty: 5, ref: 'purchase', at: `${D2} 09:00:00` });
    mov(db, id, { type: 'issue_to_counter', qty: 2, ref: 'counter', at: `${D2} 10:00:00` });
    mov(db, id, { type: 'adjustment', qty: 20, reason: 'stock_set', at: `${D2} 11:00:00` });
    const rep = svc.getReport(db, D2);
    const r = rep.items[0];
    expect(rep.status).toBe('ok');
    expect(r.received).toBe(5);
    expect(r.received_tp).toBe(5);
    expect(r.adjustment_count).toBe(1);
    expect(rep.warnings.adjustments_on_day).toBe(1);
  });

  it('closing replays backward: post-date movements are subtracted from live stock', () => {
    const { db, id } = configuredDb(); // current_stock 20 = state after ALL movements
    mov(db, id, { type: 'out', qty: 1, at: `${D1} 21:00:00` });        // sale on D1
    mov(db, id, { type: 'in', qty: 3, ref: 'purchase', at: `${D2} 09:00:00` }); // receipt on D2
    const rep = svc.getReport(db, D2);
    const r = rep.items[0];
    // closingAt(D1) = 20 - netAfter(D1) = 20 - (+3 receipt) = 17 → opening(D2) = 17
    expect(r.opening).toBe(17);
    expect(r.closing).toBe(20);   // 17 + 3 received
    const repY = svc.getReport(db, D1);
    expect(repY.items[0].closing).toBe(17); // same day closes identically
    expect(repY.items[0].sold).toBe(1);
  });

  it('whole-bottle sold: pegs accumulate across days; a bottle counts when full', () => {
    const { db, id } = configuredDb(); // 750ml
    mov(db, id, { qty: 0.08, at: `${D1} 20:00:00` }); // 60ml
    mov(db, id, { qty: 0.04, at: `${D1} 21:00:00` }); // 30ml
    mov(db, id, { qty: 0.12, at: `${D1} 22:00:00` }); // 90ml → cum 180ml
    mov(db, id, { qty: 0.76, at: `${D2} 20:00:00` }); // 570ml → cum 750 = 1 bottle on D2
    const r1 = svc.getReport(db, D1).items[0];
    const r2 = svc.getReport(db, D2).items[0];
    expect(r1.sold).toBe(0);
    expect(Math.round(r1.pending_fraction * 750)).toBe(180);
    expect(r2.sold).toBe(1);
    expect(r2.sold_raw).toBe(0.76);
    expect(Math.round(r2.pending_fraction * 750)).toBe(0);
  });

  it('physical rule: NTP-sourced sales still count fully (no exempt subtraction)', () => {
    const { db, id } = configuredDb();
    mov(db, id, { qty: 1, reason: 'sale_ntp', at: `${D2} 20:00:00` });
    const r = svc.getReport(db, D2).items[0];
    expect(r.sold).toBe(1);
    expect(r.sold_raw).toBe(1);
  });

  it('reversal pairs excluded from buckets but still change the fingerprint', () => {
    const { db, id } = configuredDb();
    const m1 = mov(db, id, { qty: 1, at: `${D2} 20:00:00` });
    const repBefore = svc.getReport(db, D2);
    mov(db, id, { qty: 1, at: `${D2} 20:05:00`, reversal: 1, related: m1 });
    const rep = svc.getReport(db, D2);
    expect(rep.items[0].sold_raw).toBe(0); // cancelled pair → no sale
    expect(rep.warnings.excluded_movements).toBe(2);
    expect(rep.dataset_hash).not.toBe(repBefore.dataset_hash);
  });
});

describe('per-pool splits (TP / Non-TP strict separation)', () => {
  it('tp_* + ntp_* reconcile to premises; NTP drains first, spill goes to TP', () => {
    const { db, id } = configuredDb(); // stock 20
    // Seed an NTP pool on D1 — a non-purchase receipt pools as exempt.
    mov(db, id, { type: 'in', qty: 6, ref: 'daily_register', at: `${D1} 09:00:00` });
    // D2: TP receipt 4, then two sales (1 + 6) that drain the NTP pool of 6.
    mov(db, id, { type: 'in', qty: 4, ref: 'purchase', at: `${D2} 09:00:00` });
    mov(db, id, { qty: 1, at: `${D2} 19:00:00` });
    mov(db, id, { qty: 6, at: `${D2} 20:00:00` });
    const r = svc.getReport(db, D2).items[0];
    // Backward replay: closing = current_stock 20; opening D2 = 23
    // (20 − net(D2 movs) = 20 − (4−7)), of which NTP 6, TP 17.
    expect(r.ntp_open).toBe(6);
    expect(r.tp_open).toBe(17);
    // Receipts: purchase → TP only; D2 has no exempt receipt.
    expect(r.tp_recv).toBe(4);
    expect(r.ntp_recv).toBe(0);
    // Sold 7 raw: NTP contributes exactly its pool (6), TP takes the rest (1).
    expect(r.ntp_sold).toBe(6);
    expect(r.tp_sold).toBe(1);
    // Reconciliation: pool columns always sum back to the premises number.
    expect(r.tp_open + r.ntp_open).toBeCloseTo(r.opening_raw, 6);
    expect(r.tp_recv + r.ntp_recv).toBeCloseTo(r.received, 6);
    expect(r.tp_sold + r.ntp_sold).toBeCloseTo(r.sold_raw, 6);
    expect(r.tp_pool + r.ntp_pool).toBeCloseTo(r.closing_raw, 6);
    // Closing pools: NTP 6−6 = 0 (spill leaves zero, not negative).
    expect(r.ntp_pool).toBe(0);
    expect(r.tp_pool).toBe(20);
  });

  it('tp-first priority drains TP; NTP stays untouched', () => {
    const { db, id } = configuredDb();
    mov(db, id, { type: 'in', qty: 6, ref: 'daily_register', at: `${D1} 09:00:00` });
    mov(db, id, { type: 'adjustment', qty: 0, reason: 'pool_tp_first', at: `${D1} 10:00:00` });
    mov(db, id, { qty: 3, at: `${D2} 20:00:00` });
    const r = svc.getReport(db, D2).items[0];
    expect(r.sell_priority).toBe('tp');
    expect(r.ntp_sold).toBe(0);
    expect(r.tp_sold).toBe(3);
    expect(r.ntp_pool).toBe(6); // NTP untouched
  });

  it('recordOut: bucket decrement + breakage vs other_out classification', () => {
    const { db, id } = configuredDb(); // counter 0, store 20
    const today = new Date();
    const d = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    expect(svc.recordOut(db, { itemId: id, qty: 1, reason: 'breakage', source: 'store' }).success).toBe(true);
    expect(svc.recordOut(db, { itemId: id, qty: 2, reason: 'staff_drink', source: 'counter' }).success).toBe(true);
    const it = one(db, `SELECT counter_stock, store_stock FROM inventory_items WHERE id=?`, [id]);
    expect(it.store_stock).toBe(19);
    expect(it.counter_stock).toBe(-2); // negative allowed — count correction fixes later
    const r = svc.getReport(db, d).items[0];
    expect(r.breakage).toBe(1);
    expect(r.other_out).toBe(2);
    expect(r.tp_out + r.ntp_out).toBeCloseTo(3, 6);
    expect(svc.recordOut(db, { itemId: id, qty: 0, reason: 'breakage' }).success).toBe(false);
    expect(svc.recordOut(db, { itemId: 9999, qty: 1, reason: 'breakage' }).success).toBe(false);
  });

  it('quickReceive: tp lands in received_tp, ntp in received_direct, godown grows', () => {
    const { db, id } = configuredDb(); // store 20
    const today = new Date();
    const d = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const uid = addUser(db, 'manager'); // created_by is FK'd — use a real user
    const r1 = svc.quickReceive(db, { itemId: id, qty: 4, pool: 'tp', tpNumber: 'TP-112233', tpDate: '2026-11-01', userId: uid, note: 'chalan' });
    expect(r1.success).toBe(true);
    const m1 = one(db, `SELECT reference_type, reason, tp_number, tp_date FROM stock_movements WHERE id=?`, [r1.movement_id]);
    expect(m1.reference_type).toBe('purchase'); // purchase ref = TP-tracked
    expect(m1.tp_number).toBe('TP-112233');
    expect(m1.tp_date).toBe('2026-11-01');
    const r2 = svc.quickReceive(db, { itemId: id, qty: 3, pool: 'ntp', userId: uid });
    expect(r2.success).toBe(true);
    const row = svc.getReport(db, d).items[0];
    expect(row.received_tp).toBe(4);
    expect(row.tp_recv).toBe(4);
    expect(row.received_direct).toBe(3);
    expect(row.ntp_recv).toBe(3);
    expect(one(db, `SELECT store_stock FROM inventory_items WHERE id=?`, [id]).store_stock).toBe(27);
    expect(svc.quickReceive(db, { itemId: id, qty: 1, pool: 'bogus' }).success).toBe(false);
    expect(svc.quickReceive(db, { itemId: id, qty: -1, pool: 'tp' }).success).toBe(false);
  });
});

describe('money join + rate/amount', () => {
  it('midnight split: one bill line over two days allocates amount by share', () => {
    const { db, id } = configuredDb();
    const bi = billLine(db, { itemId: id, qty: 2, unitPrice: 200, peg: 60 }); // line_total 400
    mov(db, id, { qty: 0.08, billItemId: bi, at: `${D1} 23:58:00` }); // 60ml yesterday
    mov(db, id, { qty: 0.08, billItemId: bi, at: `${D2} 00:02:00` }); // 60ml today
    const r1 = svc.getReport(db, D1).items[0];
    const r2 = svc.getReport(db, D2).items[0];
    expect(r1.amount).toBe(200);
    expect(r2.amount).toBe(200);
    expect(r1.rates[0].units).toBeCloseTo(1, 6);
    expect(r1.rates[0].rate).toBe(200);
    expect(r1.rates[0].unit).toBe('60ml');
    expect(r1.bill_count).toBe(1);
    expect(r2.bill_count).toBe(1); // same bill counted on both dates by design
  });

  it('unlinked sale: sold counts, amount 0, warning emitted', () => {
    const { db, id } = configuredDb();
    mov(db, id, { qty: 0.5, billItemId: null, at: `${D2} 20:00:00` });
    const rep = svc.getReport(db, D2);
    const r = rep.items[0];
    expect(r.sold_raw).toBe(0.5);
    expect(r.amount).toBe(0);
    expect(rep.warnings.unlinked_sales[0].item_id).toBe(id);
    expect(rep.warnings.unlinked_sales[0].qty_btl).toBe(0.5);
  });

  it('voided-bill movement: sold counts physically, amount excluded, warned', () => {
    const { db, id } = configuredDb();
    const bi = billLine(db, { itemId: id, qty: 1, unitPrice: 500, peg: null, voided: 1 });
    mov(db, id, { qty: 1, billItemId: bi, at: `${D2} 20:00:00` });
    const rep = svc.getReport(db, D2);
    const r = rep.items[0];
    expect(r.sold).toBe(1);
    expect(r.amount).toBe(0);
    expect(rep.warnings.voided_bill_movements).toBe(1);
  });
});

describe('verification + correction lifecycle', () => {
  it('savePhysical: zero-variance → verified; nonzero → draft w/ reason', () => {
    const { db, id } = configuredDb(); // stock 20, no movements → system 20
    const ok = svc.savePhysical(db, { date: D2, itemId: id, physical: 20, userId: null });
    expect(ok.status).toBe('verified');
    const off = svc.savePhysical(db, { date: D2, itemId: id, physical: 19, reason: 'Breakage' });
    expect(off.status).toBe('draft');
    expect(off.variance).toBe(-1);
    const v = one(db, `SELECT status, reason FROM daily_stock_verifications WHERE business_date=?`, [D2]);
    expect(v.status).toBe('draft');
    expect(v.reason).toBe('Breakage');
  });

  it('applyCorrection is idempotent and writes an audited absolute set', () => {
    const { db, id } = configuredDb();
    svc.savePhysical(db, { date: D2, itemId: id, physical: 18, reason: 'Theft-missing' });
    const key = 'fix-key-1';
    const r1 = svc.applyCorrection(db, { date: D2, itemId: id, idempotencyKey: key, userId: null });
    expect(r1.success).toBe(true);
    expect(one(db, `SELECT current_stock, store_stock FROM inventory_items WHERE id=?`, [id]).current_stock).toBe(18);
    const m = one(db, `SELECT * FROM stock_movements WHERE id=?`, [r1.movement_id]);
    expect(m.reason).toBe('daily_register_correction');
    expect(m.reference_type).toBe('daily_register');
    expect(m.quantity).toBe(18);
    const r2 = svc.applyCorrection(db, { date: D2, itemId: id, idempotencyKey: key, userId: null });
    expect(r2.already_applied).toBe(true);
    expect(r2.movement_id).toBe(r1.movement_id);
    expect(one(db, `SELECT COUNT(*) c FROM stock_movements WHERE reason='daily_register_correction'`).c).toBe(1);
  });

  it('correction clamps counter to physical and gives store the remainder', () => {
    const db = baseDb();
    const id = addLiquor(db, { stock: 20 });
    db.run(`UPDATE inventory_items SET counter_stock=5, store_stock=15 WHERE id=?`, [id]);
    svc.saveCatalog(db, { itemIds: [id] });
    svc.savePhysical(db, { date: D2, itemId: id, physical: 3, reason: 'Breakage' });
    svc.applyCorrection(db, { date: D2, itemId: id, idempotencyKey: 'k2', userId: null });
    const it = one(db, `SELECT current_stock, counter_stock, store_stock FROM inventory_items WHERE id=?`, [id]);
    expect(it.current_stock).toBe(3);
    expect(it.counter_stock).toBe(3);  // clamped — counter can't exceed physical
    expect(it.store_stock).toBe(0);
  });

  it('correction refuses on a closed day', () => {
    const { db, id } = configuredDb();
    svc.savePhysical(db, { date: D2, itemId: id, physical: 19, reason: 'Breakage' });
    svc.setDayStatus(db, { date: D2, action: 'verifyDay' });
    svc.setDayStatus(db, { date: D2, action: 'closeDay' });
    const r = svc.applyCorrection(db, { date: D2, itemId: id, idempotencyKey: 'k3' });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/closed/i);
  });
});

describe('day lifecycle + stale detection', () => {
  it('verify → close → data change flips to stale (persisted); reopen is owner-only', () => {
    const { db, id } = configuredDb();
    const owner = addUser(db, 'owner');
    const mgr = addUser(db, 'manager');
    svc.savePhysical(db, { date: D2, itemId: id, physical: 20, userId: mgr });
    const v = svc.setDayStatus(db, { date: D2, action: 'verifyDay', userId: mgr });
    expect(v.success).toBe(true);
    expect(svc.setDayStatus(db, { date: D2, action: 'verifyDay' }).success).toBe(false); // already verified
    const c = svc.setDayStatus(db, { date: D2, action: 'closeDay', userId: owner });
    expect(c.success).toBe(true);

    // non-owner reopen refused server-side
    expect(svc.setDayStatus(db, { date: D2, action: 'reopenDay', userId: mgr }).success).toBe(false);
    expect(svc.setDayStatus(db, { date: D2, action: 'reopenDay', userId: owner }).success).toBe(true);
    expect(svc.getReport(db, D2).report_status).toBe('stale');

    // re-verify, re-close, then a new movement demotes to stale on next read
    svc.setDayStatus(db, { date: D2, action: 'verifyDay' });
    svc.setDayStatus(db, { date: D2, action: 'closeDay' });
    mov(db, id, { type: 'in', qty: 1, ref: 'purchase', at: `${D2} 22:00:00` });
    const rep = svc.getReport(db, D2);
    expect(rep.report_status).toBe('stale');
    expect(rep.stale).toBe(true);
    expect(one(db, `SELECT status FROM daily_register_reports WHERE business_date=?`, [D2]).status).toBe('stale');
  });

  it('verifyDay refuses when the catalogue has issues', () => {
    const { db, id } = configuredDb();
    db.run(`UPDATE inventory_items SET bottle_size_ml = NULL WHERE id=?`, [id]);
    const v = svc.setDayStatus(db, { date: D2, action: 'verifyDay' });
    expect(v.success).toBe(false);
    expect(v.error).toMatch(/catalogue/i);
  });
});

describe('category sections + bar fields', () => {
  it('sections follow CATEGORY_ORDER and carry subtotals', () => {
    const db = baseDb();
    const beer = addLiquor(db, { name: 'KF STRONG', cat: 'Strong Beer', size: 650, stock: 24 });
    const wh = addLiquor(db, { name: 'SIGNATURE', cat: 'Whisky', stock: 10 });
    const vod = addLiquor(db, { name: 'MAGIC MOMENTS', cat: 'Vodka', stock: 8 });
    svc.saveCatalog(db, { itemIds: [beer, wh, vod] });
    const rep = svc.getReport(db, D2);
    expect(rep.sections.map((s) => s.key)).toEqual(['whisky', 'vodka', 'strong beer']);
    expect(rep.items[0].name).toBe('SIGNATURE');
    expect(rep.sections[0].subtotal.closing).toBe(10);
  });

  it('sealed_only: sealed-bottle seller true, pegged seller false; open_ml_est from pending', () => {
    const db = baseDb();
    const beer = addLiquor(db, { name: 'BEER', cat: 'Strong Beer', size: 650, stock: 24 });
    const wh = addLiquor(db, { name: 'WH', cat: 'Whisky', size: 750, stock: 10 });
    svc.saveCatalog(db, { itemIds: [beer, wh] });
    mov(db, beer, { qty: 2, billItemId: billLine(db, { itemId: beer, qty: 2, unitPrice: 180, peg: null }), at: `${D2} 20:00:00` });
    mov(db, wh, { qty: 0.16, billItemId: billLine(db, { itemId: wh, qty: 2, unitPrice: 200, peg: 60 }), at: `${D2} 21:00:00` });
    const rep = svc.getReport(db, D2);
    const b = rep.items.find((r) => r.item_id === beer);
    const w = rep.items.find((r) => r.item_id === wh);
    expect(b.sealed_only).toBe(true);
    expect(w.sealed_only).toBe(false);
    expect(w.poured_ml).toBe(120);
    expect(w.open_ml_est).toBe(120);
  });
});

describe('count grammar', () => {
  const P = svc.parseCountInput;
  it('parses bottles, bottles+ml, cases, cases+bottles+ml', () => {
    expect(P('9', 750).total).toBe(9);
    expect(P('9+420', 750).total).toBeCloseTo(9 + 420 / 750, 6);
    expect(P('2c', 750, 12).total).toBe(24);
    expect(P('2c+3', 750, 12).total).toBe(27);
    expect(P('2c+3+400', 750, 12).total).toBeCloseTo(27 + 400 / 750, 6);
    expect(P('9.5', 750).total).toBe(9.5);
  });
  it('rejects junk, ml >= size, and cases without a case_size', () => {
    expect(P('abc', 750).ok).toBe(false);
    expect(P('9+800', 750).ok).toBe(false);
    expect(P('9+750', 750).ok).toBe(false);
    expect(P('2c', 750, 0).ok).toBe(false);
    expect(P('1+2+3+4', 750).ok).toBe(false);
  });
  it('rejects a bare three-part count — the middle number must not be dropped', () => {
    // '2+3+400' used to silently discard the 3 (openMl overwritten) → wrong count.
    expect(P('2+3+400', 750).ok).toBe(false);
    // '2c+3+400' stays legal — case, bottles, ml.
    expect(P('2c+3+400', 750, 12).ok).toBe(true);
    expect(P('2c+3+400+5', 750, 12).ok).toBe(false);
  });
  it('formatCountSplit mirrors the placeholder grammar', () => {
    const s = svc.formatCountSplit(23.5, 750);
    expect(s.full).toBe(23);
    expect(s.openMl).toBe(375);
  });
});

describe('history, dates, print', () => {
  it('getDates unions movement + verification + report dates desc', () => {
    const { db, id } = configuredDb();
    mov(db, id, { qty: 1, at: `${D1} 20:00:00` });
    svc.savePhysical(db, { date: D2, itemId: id, physical: 19, reason: 'x' });
    const d = svc.getDates(db);
    expect(d.dates[0]).toBe(D2);
    expect(d.dates).toContain(D1);
  });

  it('opening_mismatches warn when computed opening ≠ last verified physical', () => {
    const { db, id } = configuredDb();
    svc.savePhysical(db, { date: D1, itemId: id, physical: 18 }); // system was 20 → draft
    db.run(`UPDATE daily_stock_verifications SET status='verified' WHERE business_date=?`, [D1]);
    const rep = svc.getReport(db, D2);
    expect(rep.warnings.opening_mismatches[0].item_id).toBe(id);
    expect(rep.warnings.opening_mismatches[0].last_physical_closing).toBe(18);
    expect(rep.warnings.opening_mismatches[0].computed_opening).toBe(20);
  });

  it('print HTML: licence header, section rows, totals, 3 signature lines', () => {
    const { db, id } = configuredDb();
    mov(db, id, { qty: 1, billItemId: billLine(db, { itemId: id, qty: 1, unitPrice: 500, peg: null }), at: `${D2} 20:00:00` });
    const rep = svc.getReport(db, D2);
    const meta = require('../services/excise/ExciseReportService').getExciseMeta(db);
    const html = svc.buildRegisterPdfHtml(meta, rep, D2);
    expect(html).toContain('DAILY STOCK &amp; SALES REGISTER');
    expect(html).toContain('WHISKY');
    expect(html).toContain('GRAND TOTAL');
    expect(html).toContain('Stock Keeper');
    expect(html).toContain('Licensee');
    expect(html).toContain(rep.dataset_hash);
  });

  it('bad date rejected everywhere', () => {
    const { db, id } = configuredDb();
    expect(svc.getReport(db, 'not-a-date').status).toBe('error');
    expect(svc.savePhysical(db, { date: 'x', itemId: id, physical: 1 }).success).toBe(false);
    expect(svc.applyCorrection(db, { date: 'x', itemId: id, idempotencyKey: 'k' }).success).toBe(false);
    expect(svc.setDayStatus(db, { date: 'x', action: 'verifyDay' }).success).toBe(false);
  });
});

describe('missed sale from register', () => {
  it('lists peg and bottle menu options for a brand', () => {
    const { db, id } = configuredDb();
    db.run(`INSERT INTO categories (name) VALUES ('Whisky')`);
    const catId = lastId(db);
    db.run(`INSERT INTO menu_items (name, price, category_id, inventory_item_id, peg_size_ml)
            VALUES (?,?,?,?,?)`, ['60 ML', 150, catId, id, 60]);
    db.run(`INSERT INTO menu_items (name, price, category_id, inventory_item_id, peg_size_ml)
            VALUES (?,?,?,?,?)`, ['BOTTLE', 1200, catId, id, null]);
    const res = svc.getItemSaleOptions(db, id);
    expect(res.success).toBe(true);
    expect(res.options.map((o) => o.peg_size_ml)).toEqual([60, null]);
    expect(res.options[0].unit_label).toContain('60');
    expect(res.options[1].unit_label).toMatch(/Bottle/i);
  });

  it('lists day bills attributed via stock movements', () => {
    const { db, id } = configuredDb();
    const bi = billLine(db, { itemId: id, qty: 2, unitPrice: 150, peg: 60 });
    mov(db, id, { qty: 0.16, billItemId: bi, at: `${D2} 18:00:00` });
    const res = svc.getItemDayBills(db, D2, id);
    expect(res.success).toBe(true);
    expect(res.bills.length).toBe(1);
    expect(res.bills[0].bill_number).toMatch(/^B-T/);
  });

  it('createMissedSale blocked when day is closed', () => {
    const { db, id } = configuredDb();
    db.run(`INSERT INTO daily_register_reports (business_date, status, dataset_hash)
            VALUES (?, 'closed', 'x')`, [D2]);
    const res = svc.createMissedSale(db, {
      date: D2, itemId: id, lines: [{ menu_item_id: 1, quantity: 1 }], userId: 1,
    });
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/closed/i);
  });
});
