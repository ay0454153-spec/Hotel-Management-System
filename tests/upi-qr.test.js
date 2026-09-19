// tests/upi-qr.test.js
// Offline UPI QR — focused tests for the pre-payment on-screen QR feature.
//
// Covers the spec's Part 15 matrix:
//   QR payload correctness · payment separation (QR never settles) ·
//   payment confirmation · duplication guard · cancellation guard ·
//   offline generation · print-path regression (same shared helper).
//
// The UPI helpers are pure (electron/utils/upi.js) — no Electron, no DB, no
// network — so they import cleanly here. Payment behaviour is exercised
// against the real domain services on an in-memory sql.js database built
// from the production SCHEMA + phase-1 migrations.

const { getSql, one, all } = require('./db-helpers');
const { SCHEMA } = require('../database/schema');
const { MIGRATIONS } = require('../database/phase1_foundation_migrations');
const { buildUpiUrl, buildUpiQrDataUrl } = require('../electron/utils/upi');
const { PaymentService } = require('../services/commercial/PaymentService');
const { BillingTransactionService } = require('../services/commercial/BillingTransactionService');

// Build an in-memory DB with the real schema + migrations (payments, bill_items…)
async function makeDb() {
  const SQL = await getSql();
  const db = new SQL.Database();
  db.run(SCHEMA);
  for (const m of MIGRATIONS) {
    try { m.up(db); } catch (e) { /* idempotent guards already handle re-runs */ }
  }
  return db;
}

// Seed a table + billed order + unpaid bill + UPI merchant settings.
function seedBill(db, { grandTotal = 1500, upiId = 'hotel@upi', payee = 'HotelBarDost' } = {}) {
  db.run(`INSERT INTO tables (table_number, status) VALUES ('T1','billing')`);
  const tableId = one(db, 'SELECT id FROM tables').id;
  db.run(`INSERT INTO orders (table_id, status, order_type) VALUES (?, 'billed', 'dine_in')`, [tableId]);
  const orderId = one(db, 'SELECT id FROM orders').id;
  db.run(
    `INSERT INTO bills (order_id, bill_number, grand_total, payment_method) VALUES (?, 'BILL-0036', ?, 'cash')`,
    [orderId, grandTotal]
  );
  const billId = one(db, 'SELECT id FROM bills').id;
  if (upiId != null) {
    db.run(`INSERT INTO settings (key, value) VALUES ('upi_id', ?)`, [upiId]);
    db.run(`INSERT INTO settings (key, value) VALUES ('upi_payee_name', ?)`, [payee]);
  }
  return { tableId, orderId, billId };
}

// Mirror of getBillData's UPI join — what the IPC/helper actually consumes.
function billForQr(db, billId) {
  const b = one(db, 'SELECT * FROM bills WHERE id = ?', [billId]);
  if (!b) return null;
  const upi = one(db, `SELECT value FROM settings WHERE key='upi_id'`);
  const pn = one(db, `SELECT value FROM settings WHERE key='upi_payee_name'`);
  const rn = one(db, `SELECT value FROM settings WHERE key='restaurant_name'`);
  return { ...b, upi_id: upi?.value, upi_payee_name: pn?.value, restaurant_name: rn?.value };
}

describe('UPI QR — payload builder (buildUpiUrl)', () => {
  const base = { upi_id: 'hotel@upi', upi_payee_name: 'HotelBarDost', grand_total: 1500, bill_number: 'BILL-0036' };

  test('builds correct pa / pn / am / cu', () => {
    const url = buildUpiUrl(base);
    expect(url).toContain('upi://pay?');
    expect(url).toContain('pa=hotel%40upi');
    expect(url).toContain('pn=HotelBarDost');
    expect(url).toContain('am=1500.00');
    expect(url).toContain('cu=INR');
  });

  test('amount comes from authoritative grand_total, not bill_number', () => {
    const url = buildUpiUrl({ ...base, grand_total: 1500, bill_number: 'BILL-0036' });
    expect(url).toContain('am=1500.00');
    expect(url).not.toContain('am=BILL');
    expect(url).not.toContain('0036.00');
  });

  test('payee falls back to restaurant_name when upi_payee_name absent', () => {
    const url = buildUpiUrl({ upi_id: 'hotel@upi', restaurant_name: 'My Hotel', grand_total: 200 });
    expect(url).toContain('pn=My%20Hotel');
  });

  test('encodes special characters safely', () => {
    const url = buildUpiUrl({ upi_id: 'a&b@upi', upi_payee_name: 'A & B Hotel', grand_total: 10 });
    expect(url).toContain('pa=a%26b%40upi');
    expect(url).toContain('pn=A%20%26%20B%20Hotel');
  });

  test('returns null when UPI ID missing', () => {
    expect(buildUpiUrl({ grand_total: 100 })).toBeNull();
    expect(buildUpiUrl({ upi_id: '', grand_total: 100 })).toBeNull();
    expect(buildUpiUrl(null)).toBeNull();
  });

  test('two-decimal amount formatting', () => {
    expect(buildUpiUrl({ upi_id: 'x@upi', grand_total: 99.9 })).toContain('am=99.90');
    expect(buildUpiUrl({ upi_id: 'x@upi', grand_total: 0 })).toContain('am=0.00');
  });
});

describe('UPI QR — data URL generation (buildUpiQrDataUrl)', () => {
  test('produces a PNG data URL offline', async () => {
    const dataUrl = await buildUpiQrDataUrl({ upi_id: 'hotel@upi', upi_payee_name: 'H', grand_total: 1500 });
    expect(typeof dataUrl).toBe('string');
    expect(dataUrl).toMatch(/^data:image\/png;base64,/);
  });

  test('returns null when UPI ID missing (no invalid QR)', async () => {
    expect(await buildUpiQrDataUrl({ grand_total: 100 })).toBeNull();
  });

  test('deterministic — same bill regenerates an equivalent payload', async () => {
    const bill = { upi_id: 'hotel@upi', upi_payee_name: 'H', grand_total: 1500 };
    const a = await buildUpiQrDataUrl(bill);
    const b = await buildUpiQrDataUrl(bill);
    expect(a).toBe(b); // restart/reopen yields the identical QR
  });
});

describe('UPI QR — payment separation (QR display never settles)', () => {
  test('generating the QR mutates no payment/bill/order/table/stock state', async () => {
    const db = await makeDb();
    const { billId, orderId, tableId } = seedBill(db);
    const bill = billForQr(db, billId);

    // This is exactly what billing:getUpiQr does — build + encode, nothing else.
    const dataUrl = await buildUpiQrDataUrl(bill);
    expect(dataUrl).toMatch(/^data:image\/png;base64,/);

    expect(one(db, 'SELECT COUNT(*) c FROM payments').c).toBe(0);          // no payments row
    expect(one(db, 'SELECT paid_at FROM bills WHERE id=?', [billId]).paid_at).toBeNull(); // unpaid
    expect(one(db, 'SELECT status FROM orders WHERE id=?', [orderId]).status).toBe('billed'); // still billed
    expect(one(db, 'SELECT status FROM tables WHERE id=?', [tableId]).status).toBe('billing'); // table held
    expect(one(db, 'SELECT COUNT(*) c FROM stock_movements').c).toBe(0);   // no stock movement
    expect(one(db, 'SELECT payment_method FROM bills WHERE id=?', [billId]).payment_method).toBe('cash'); // unchanged
  });
});

describe('UPI QR — payment confirmation (existing completePayment)', () => {
  test("completePayment('upi') records UPI payment and settles the bill", async () => {
    const db = await makeDb();
    const { billId, orderId, tableId } = seedBill(db, { grandTotal: 1500 });
    const tx = new BillingTransactionService(db);

    const res = tx.completePayment({ billId, paymentMethod: 'upi' });
    expect(res.paymentMethod).toBe('upi');

    const pay = one(db, 'SELECT * FROM payments WHERE bill_id=?', [billId]);
    expect(pay.method).toBe('upi');
    expect(pay.amount).toBe(1500);                                        // authoritative bill amount
    expect(pay.status).toBe('completed');

    const bill = one(db, 'SELECT * FROM bills WHERE id=?', [billId]);
    expect(bill.payment_method).toBe('upi');
    expect(bill.paid_at).not.toBeNull();

    expect(one(db, 'SELECT status FROM orders WHERE id=?', [orderId]).status).toBe('paid');
    expect(one(db, 'SELECT status FROM tables WHERE id=?', [tableId]).status).toBe('available'); // released
  });

  test('payBill records method=upi and sets paid_at when fully covered', async () => {
    const db = await makeDb();
    const { billId } = seedBill(db, { grandTotal: 800 });
    const ps = new PaymentService(db);
    ps.payBill({ billId, amount: 800, method: 'upi' });
    expect(one(db, 'SELECT method FROM payments WHERE bill_id=?', [billId]).method).toBe('upi');
    expect(one(db, 'SELECT paid_at FROM bills WHERE id=?', [billId]).paid_at).not.toBeNull();
    expect(ps.getBillState(billId)).toBe('paid');
  });
});

describe('UPI QR — duplication & cancellation guards (existing domain)', () => {
  test('second confirmation is protected — no duplicate payment row', async () => {
    const db = await makeDb();
    const { billId } = seedBill(db, { grandTotal: 1500 });
    const tx = new BillingTransactionService(db);
    tx.completePayment({ billId, paymentMethod: 'upi' });
    const again = tx.completePayment({ billId, paymentMethod: 'upi' });
    expect(again.alreadyPaid).toBe(true);
    expect(one(db, 'SELECT COUNT(*) c FROM payments WHERE bill_id=?', [billId]).c).toBe(1);
  });

  test('payBill on an already-paid bill throws billAlreadyPaid', async () => {
    const db = await makeDb();
    const { billId } = seedBill(db, { grandTotal: 500 });
    const ps = new PaymentService(db);
    ps.payBill({ billId, amount: 500, method: 'upi' });
    expect(() => ps.payBill({ billId, amount: 500, method: 'upi' })).toThrow();
    expect(one(db, 'SELECT COUNT(*) c FROM payments WHERE bill_id=?', [billId]).c).toBe(1);
  });

  test('cancelled/voided bill cannot be confirmed as paid', async () => {
    const db = await makeDb();
    const { billId } = seedBill(db, { grandTotal: 1500 });
    db.run('UPDATE bills SET is_voided=1 WHERE id=?', [billId]);
    const tx = new BillingTransactionService(db);
    expect(() => tx.completePayment({ billId, paymentMethod: 'upi' })).toThrow();
    expect(one(db, 'SELECT COUNT(*) c FROM payments WHERE bill_id=?', [billId]).c).toBe(0);
  });
});

describe('UPI QR — print-path regression', () => {
  test('the shared helper the receipt/PDF path uses still yields a QR', async () => {
    // printBillInternal/printBill/billToPDF all call buildUpiQrDataUrl(bill)
    // gated on payment_method==='upi'. Same helper → same payload → no drift.
    const db = await makeDb();
    const { billId } = seedBill(db, { grandTotal: 1500 });
    db.run(`UPDATE bills SET payment_method='upi' WHERE id=?`, [billId]);
    const bill = billForQr(db, billId);
    expect(bill.payment_method).toBe('upi');
    const dataUrl = await buildUpiQrDataUrl(bill);
    expect(dataUrl).toMatch(/^data:image\/png;base64,/);
    // And the payload is identical to the on-screen one (single source).
    expect(buildUpiUrl(bill)).toContain('am=1500.00');
  });
});
