// tests/excise.test.js
// Focused tests for services/excise/ExciseReportService.js — the read-only
// excise reporting layer. Uses a minimal in-memory schema (only the columns
// the service queries) so tests are isolated from production migrations.
const { getSql } = require('./db-helpers');
const svc = require('../services/excise/ExciseReportService');

const SCHEMA = `
CREATE TABLE inventory_items (
  id INTEGER PRIMARY KEY,
  name TEXT,
  category TEXT,
  excise_class TEXT,
  origin TEXT DEFAULT 'im',
  bottle_size_ml REAL DEFAULT 750,
  current_stock REAL DEFAULT 0,
  is_liquor INTEGER DEFAULT 0
);
CREATE TABLE stock_movements (
  id INTEGER PRIMARY KEY,
  inventory_item_id INTEGER,
  movement_type TEXT,
  quantity REAL,
  reference_type TEXT,
  reference_id INTEGER,
  reason TEXT,
  is_reversal INTEGER DEFAULT 0,
  related_movement_id INTEGER,
  reversal_group_id TEXT,
  bill_item_id INTEGER,
  purchase_item_id INTEGER,
  created_at TEXT
);
CREATE TABLE purchases (
  id INTEGER PRIMARY KEY,
  tp_number TEXT,
  tp_date TEXT,
  invoice_number TEXT,
  excise_exempt INTEGER DEFAULT 0,
  supplier_id INTEGER
);
CREATE TABLE suppliers (id INTEGER PRIMARY KEY, name TEXT);
CREATE TABLE bill_items (id INTEGER PRIMARY KEY, peg_size_ml REAL, quantity REAL);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
`;

let db;
let movId = 0;

function item(id, name, opts = {}) {
  db.run(
    `INSERT INTO inventory_items (id, name, category, excise_class, origin, bottle_size_ml, current_stock, is_liquor)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
    [id, name, opts.category || 'Liquor', 'excise_class' in opts ? opts.excise_class : 'spirits', opts.origin ?? 'im', opts.bottle_size_ml ?? 750, opts.current_stock ?? 0]
  );
}

function setStock(id, qty) {
  db.run('UPDATE inventory_items SET current_stock = ? WHERE id = ?', [qty, id]);
}

function move(itemId, type, qty, date, opts = {}) {
  movId += 1;
  db.run(
    `INSERT INTO stock_movements
     (id, inventory_item_id, movement_type, quantity, reference_type, reference_id, reason,
      is_reversal, related_movement_id, reversal_group_id, bill_item_id, purchase_item_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [movId, itemId, type, qty, opts.ref_type || null, opts.ref_id || null, opts.reason || null,
     opts.is_reversal ? 1 : 0, opts.related_movement_id || null, opts.reversal_group_id || null,
     opts.bill_item_id || null, opts.purchase_item_id || null, `${date} 12:00:00`]
  );
  return movId;
}

function purchase(id, opts = {}) {
  db.run(
    'INSERT INTO purchases (id, tp_number, tp_date, invoice_number, excise_exempt, supplier_id) VALUES (?, ?, ?, ?, ?, ?)',
    [id, opts.tp || null, opts.tp_date || null, opts.invoice || null, opts.excise_exempt ? 1 : 0, opts.supplier_id || null]
  );
}

function supplier(id, name) {
  db.run('INSERT INTO suppliers (id, name) VALUES (?, ?)', [id, name]);
}

function billItem(id, pegMl, qty) {
  db.run('INSERT INTO bill_items (id, peg_size_ml, quantity) VALUES (?, ?, ?)', [id, pegMl, qty]);
}

// Simulate a bill sale: 'out' movement with reference_type='bill'.
// qty = fractional source bottles (peg_ml/bottle_ml per peg × count).
function sale(itemId, qty, date, billItemId = null) {
  return move(itemId, 'out', qty, date, { ref_type: 'bill', ref_id: 1, bill_item_id: billItemId });
}

function receipt(itemId, qty, date, purchaseId = null) {
  return move(itemId, 'in', qty, date, { ref_type: 'purchase', ref_id: purchaseId });
}

// Simulate ReversalService.reverseMovement: new movement flagged is_reversal=1
// with related_movement_id → original.
function reverse(originalMovId, itemId, type, qty, date) {
  return move(itemId, type, qty, date, {
    ref_type: 'reversal', is_reversal: true,
    related_movement_id: originalMovId, reversal_group_id: `rev-${originalMovId}`,
  });
}

function regRow(data, brandId) {
  return data.register.find((r) => r.brand_id === brandId);
}

beforeEach(async () => {
  const SQL = await getSql();
  db = new SQL.Database();
  db.run(SCHEMA);
  movId = 0;
});

describe('excise dataset — movement classification', () => {
  it('classifies bill out-movements as sales, purchase in-movements as receipts', () => {
    item(1, 'Whisky', { bottle_size_ml: 750 });
    setStock(1, 10);
    purchase(1, { tp: 'TP-1' });
    receipt(1, 12, '2026-09-10', 1);
    sale(1, 2, '2026-09-10');
    const ds = svc.buildExciseDataset(db);
    const kinds = ds.movements.map((m) => m.kind).sort();
    expect(kinds).toEqual(['receipt', 'sale']);
  });

  it('excludes reversal pairs entirely (bill cancel → no phantom sale/receipt)', () => {
    item(1, 'Whisky', { bottle_size_ml: 750 });
    setStock(1, 10);
    const orig = sale(1, 2, '2026-09-10');
    reverse(orig, 1, 'in', 2, '2026-09-10');
    const ds = svc.buildExciseDataset(db);
    expect(ds.movements.length).toBe(0);
    expect(ds.excluded.length).toBe(2);
  });

  it('excludes purchase-cancel reversal pairs (no phantom sale)', () => {
    item(1, 'Whisky', { bottle_size_ml: 750 });
    setStock(1, 0);
    purchase(1, { tp: 'TP-1' });
    const orig = receipt(1, 12, '2026-09-10', 1);
    reverse(orig, 1, 'out', 12, '2026-09-10');
    const ds = svc.buildExciseDataset(db);
    expect(ds.movements.length).toBe(0);
    const data = svc.getDailyRegisterData(db, '2026-09-10');
    const row = regRow(data, 1);
    expect(row.purchased_today).toBe(0);
    expect(row.sold_today).toBe(0);
  });

  it('separates breakage from sales', () => {
    item(1, 'Whisky', { bottle_size_ml: 750 });
    setStock(1, 8);
    sale(1, 1, '2026-09-10');
    move(1, 'out', 1, '2026-09-10', { reason: 'breakage' });
    const data = svc.getDailyRegisterData(db, '2026-09-10');
    const row = regRow(data, 1);
    expect(row.sold_today).toBe(1);
    expect(row.breakage_today).toBe(1);
  });

  it('does not count internal transfers or adjustments as receipts/sales', () => {
    item(1, 'Whisky', { bottle_size_ml: 750 });
    setStock(1, 10);
    move(1, 'issue_to_counter', 5, '2026-09-10');
    move(1, 'return_to_store', 2, '2026-09-10');
    move(1, 'adjustment', 10, '2026-09-10');
    const data = svc.getDailyRegisterData(db, '2026-09-10');
    const row = regRow(data, 1);
    expect(row.purchased_today).toBe(0);
    expect(row.sold_today).toBe(0);
    expect(data.warnings.adjustments).toBe(1);
  });

  it('keeps excise-exempt purchases out of receipts but inside stock', () => {
    item(1, 'Whisky', { bottle_size_ml: 750 });
    purchase(1, { excise_exempt: true });
    receipt(1, 10, '2026-09-10', 1);
    setStock(1, 10);
    const data = svc.getDailyRegisterData(db, '2026-09-10');
    const row = regRow(data, 1);
    expect(row.purchased_today).toBe(0);   // hidden from receipts
    expect(row.exempt_in_today).toBe(10);   // tracked separately
    expect(row.closing_stock).toBe(10);     // but present in stock
  });
});

describe('FL-3A daily — source-bottle sale sizing (client rule)', () => {
  it('A: 180ml bottle + 90ml peg → 0.5 sale under the 180 column', () => {
    item(1, 'Rum', { bottle_size_ml: 180 });
    setStock(1, 9.5);
    billItem(1, 90, 1);
    sale(1, 0.5, '2026-09-10', 1); // 90/180 = 0.5 source bottles
    const data = svc.getDailyRegisterData(db, '2026-09-10');
    const row = regRow(data, 1);
    expect(row.sold_today).toBeCloseTo(0.5, 3);
    expect(row.buckets.sales[180]).toBeCloseTo(0.5, 3);
    expect(row.buckets.sales[90] || 0).toBe(0); // NOT under 90
  });

  it('B: 180ml bottle + 60ml peg → 0.333 under the 180 column', () => {
    item(1, 'Rum', { bottle_size_ml: 180 });
    setStock(1, 9.667);
    sale(1, 60 / 180, '2026-09-10');
    const data = svc.getDailyRegisterData(db, '2026-09-10');
    const row = regRow(data, 1);
    expect(row.buckets.sales[180]).toBeCloseTo(0.333, 2);
  });

  it('C: 750ml bottle + 180ml peg → 0.24 under the 750 column', () => {
    item(1, 'Whisky', { bottle_size_ml: 750 });
    setStock(1, 9.76);
    sale(1, 180 / 750, '2026-09-10');
    const data = svc.getDailyRegisterData(db, '2026-09-10');
    const row = regRow(data, 1);
    expect(row.buckets.sales[750]).toBeCloseTo(0.24, 2);
  });

  it('D: multiple peg sales aggregate under the source column', () => {
    item(1, 'Rum', { bottle_size_ml: 180 });
    setStock(1, 8);
    sale(1, 0.5, '2026-09-10');
    sale(1, 0.5, '2026-09-10');
    sale(1, 1, '2026-09-10');
    const data = svc.getDailyRegisterData(db, '2026-09-10');
    expect(regRow(data, 1).buckets.sales[180]).toBeCloseTo(2, 3);
  });

  it('E: same brand in two bottle sizes reports under each own column', () => {
    item(1, 'Rum 180', { bottle_size_ml: 180 });
    item(2, 'Rum 90', { bottle_size_ml: 90 });
    setStock(1, 9); setStock(2, 19);
    sale(1, 1, '2026-09-10');
    sale(2, 1, '2026-09-10');
    const data = svc.getDailyRegisterData(db, '2026-09-10');
    expect(regRow(data, 1).buckets.sales[180]).toBe(1);
    expect(regRow(data, 2).buckets.sales[90]).toBe(1);
  });

  it('F: purchase + sale same day → opening + receipt − sale = closing', () => {
    item(1, 'Whisky', { bottle_size_ml: 750 });
    purchase(1, { tp: 'TP-9' });
    receipt(1, 12, '2026-09-10', 1);
    sale(1, 3, '2026-09-10');
    setStock(1, 9);
    const data = svc.getDailyRegisterData(db, '2026-09-10');
    const row = regRow(data, 1);
    expect(row.opening_stock).toBe(0);
    expect(row.purchased_today).toBe(12);
    expect(row.sold_today).toBe(3);
    expect(row.closing_stock).toBe(9);
  });

  it('I: multiple TPs on the same day are all preserved', () => {
    item(1, 'Whisky', { bottle_size_ml: 750 });
    purchase(1, { tp: 'TP-123' });
    purchase(2, { tp: 'TP-124' });
    receipt(1, 6, '2026-09-10', 1);
    receipt(1, 6, '2026-09-10', 2);
    setStock(1, 12);
    const data = svc.getDailyRegisterData(db, '2026-09-10');
    const tps = regRow(data, 1).purchase_details.map((p) => p.tp_number);
    expect(tps).toContain('TP-123');
    expect(tps).toContain('TP-124');
  });

  it('L: zero-activity brands still produce rows', () => {
    item(1, 'Whisky', { bottle_size_ml: 750 });
    item(2, 'Vodka', { bottle_size_ml: 750 });
    setStock(1, 5); setStock(2, 0);
    const data = svc.getDailyRegisterData(db, '2026-09-10');
    expect(data.register.length).toBe(2);
    expect(regRow(data, 2).sold_today).toBe(0);
  });

  it('M: opening = prior closing across days', () => {
    item(1, 'Whisky', { bottle_size_ml: 750 });
    purchase(1, { tp: 'T' });
    receipt(1, 10, '2026-09-09', 1);
    sale(1, 2, '2026-09-09');
    sale(1, 1, '2026-09-10');
    setStock(1, 7);
    const d9 = svc.getDailyRegisterData(db, '2026-09-09');
    const d10 = svc.getDailyRegisterData(db, '2026-09-10');
    expect(regRow(d9, 1).closing_stock).toBe(8);
    expect(regRow(d10, 1).opening_stock).toBe(8);
  });
});

describe('classification + origin grouping', () => {
  it('J: items group under their excise_class sections', () => {
    item(1, 'Whisky', { excise_class: 'spirits' });
    item(2, 'Beer', { excise_class: 'fermented', bottle_size_ml: 650 });
    item(3, 'Wine', { excise_class: 'wine', bottle_size_ml: 750 });
    const data = svc.getDailyRegisterData(db, '2026-09-10');
    expect(regRow(data, 1).section_key).toBe('spirits-im');
    expect(regRow(data, 2).section_key).toBe('fermented');
    expect(regRow(data, 3).section_key).toBe('wine-im');
  });

  it('K: origin splits imported vs indian-made', () => {
    item(1, 'Scotch', { excise_class: 'spirits', origin: 'imp' });
    item(2, 'Whisky', { excise_class: 'spirits', origin: 'im' });
    const data = svc.getDailyRegisterData(db, '2026-09-10');
    expect(regRow(data, 1).section_key).toBe('spirits-imp');
    expect(regRow(data, 2).section_key).toBe('spirits-im');
  });

  it('missing excise_class → unclassified section + warning', () => {
    item(1, 'Mystery', { excise_class: null });
    const data = svc.getDailyRegisterData(db, '2026-09-10');
    expect(regRow(data, 1).section_key).toBe('unclassified');
    expect(data.warnings.unclassified.map((u) => u.name)).toContain('Mystery');
  });
});

describe('FL-3 period register (chatai)', () => {
  it('produces date rows with running balances per section', () => {
    item(1, 'Beer', { excise_class: 'fermented', bottle_size_ml: 650 });
    purchase(1, { tp: 'TP-1' });
    receipt(1, 24, '2026-09-01', 1);
    sale(1, 4, '2026-09-02');
    setStock(1, 20);
    const data = svc.getChataiData(db, '2026-09-01', '2026-09-03');
    const sec = data.sections.find((s) => s.key === 'fermented');
    expect(sec.days.length).toBe(3);
    expect(sec.days[0].receipts[650]).toBe(24);
    expect(sec.days[1].sales[650]).toBe(4);
    expect(sec.days[1].opening[650]).toBe(24); // day2 opens at day1 close
    expect(sec.days[2].opening[650]).toBe(20);
    expect(sec.days[0].bulk_litres).toBeNull(); // stays blank
    expect(sec.days[0].tp).toBe('TP-1');
  });
});

describe('month-wise + litre-wise', () => {
  it('month-wise aggregates the month per brand', () => {
    item(1, 'Whisky', { bottle_size_ml: 750 });
    purchase(1, { tp: 'T' });
    receipt(1, 12, '2026-09-05', 1);
    sale(1, 3, '2026-09-20');
    setStock(1, 9);
    const data = svc.getMonthlyStatementData(db, 2026, 9);
    const row = data.statement.find((r) => r.brand_id === 1);
    expect(row.opening_stock).toBe(0);
    expect(row.total_purchased).toBe(12);
    expect(row.total_sold).toBe(3);
    expect(row.closing_stock).toBe(9);
  });

  it('O: litre-wise converts qty × bottle ml / 1000', () => {
    item(1, 'Whisky', { bottle_size_ml: 750 });
    purchase(1, { tp: 'T' });
    receipt(1, 12, '2026-09-05', 1); // 12 × 750 = 9 L
    sale(1, 2, '2026-09-20');        // 2 × 750 = 1.5 L
    setStock(1, 10);
    const data = svc.getLitreStatementData(db, 2026, 9);
    const sec = data.sections.find((s) => s.key === 'spirits-im');
    const row = sec.rows.find((r) => r.brand_id === 1);
    expect(row.receipt_litres).toBeCloseTo(9, 3);
    expect(row.sale_litres).toBeCloseTo(1.5, 3);
    expect(row.closing_litres).toBeCloseTo(7.5, 3);
  });
});

describe('FLR-4 monthly return', () => {
  it('populates official rows; non-official rows stay blank', () => {
    item(1, 'Whisky', { excise_class: 'spirits', origin: 'im', bottle_size_ml: 750 });
    purchase(1, { tp: 'T' });
    receipt(1, 12, '2026-09-05', 1);
    sale(1, 3, '2026-09-20');
    setStock(1, 9);
    const data = svc.getFLR4Data(db, 2026, 9);
    const col = 'sp_im_750';
    const row = (k) => data.rows.find((r) => r.key === k);
    expect(row('opening').values[col]).toBe(0);
    expect(row('received').values[col]).toBe(12);
    expect(row('total').values[col]).toBe(12);
    expect(row('received_apr').values[col]).toBe(12);
    expect(row('sold_month').values[col]).toBe(3);
    expect(row('sold_apr').values[col]).toBe(3);
    expect(row('closing').values[col]).toBe(9);
    expect(row('sold_corresponding').values).toBeNull(); // client addition — blank
    expect(row('breakages').values).toBeNull();          // blank — no breakage data
  });

  it('N: April cumulative spans Apr-1 → month end', () => {
    item(1, 'Whisky', { excise_class: 'spirits', origin: 'im', bottle_size_ml: 750 });
    purchase(1, { tp: 'T' });
    receipt(1, 10, '2026-04-10', 1); // in FY
    receipt(1, 5, '2026-09-05', 1);  // in month
    sale(1, 2, '2026-05-01');        // in FY, before month
    sale(1, 3, '2026-09-20');        // in month
    setStock(1, 10);
    const data = svc.getFLR4Data(db, 2026, 9);
    const col = 'sp_im_750';
    const row = (k) => data.rows.find((r) => r.key === k);
    expect(row('received').values[col]).toBe(5);   // month only
    expect(row('received_apr').values[col]).toBe(15); // Apr→Sep
    expect(row('sold_month').values[col]).toBe(3);
    expect(row('sold_apr').values[col]).toBe(5);
  });

  it('Q: mild liquor sales land in mild columns (non-permit row)', () => {
    item(1, 'Mild Beer', { excise_class: 'mild', bottle_size_ml: 650 });
    sale(1, 4, '2026-09-10');
    setStock(1, 6);
    const data = svc.getFLR4Data(db, 2026, 9);
    const sold = data.rows.find((r) => r.key === 'sold_month');
    expect(sold.values['mild_650']).toBe(4);
    expect(sold.values['sp_im_750']).toBe(0);
  });

  it('R: breakage movements populate the breakage row, not sales', () => {
    item(1, 'Whisky', { excise_class: 'spirits', origin: 'im', bottle_size_ml: 750 });
    sale(1, 2, '2026-09-10');
    move(1, 'out', 1, '2026-09-12', { reason: 'breakage' });
    setStock(1, 7);
    const data = svc.getFLR4Data(db, 2026, 9);
    const col = 'sp_im_750';
    const row = (k) => data.rows.find((r) => r.key === k);
    expect(row('sold_month').values[col]).toBe(2);
    expect(row('breakages').values[col]).toBe(1);
    expect(row('closing').values[col]).toBe(7);
  });
});

describe('reconciliation + historical safety', () => {
  it('T: opening + receipts − sales − breakage − other = closing, per item', () => {
    item(1, 'Whisky', { bottle_size_ml: 750 });
    item(2, 'Beer', { excise_class: 'fermented', bottle_size_ml: 650 });
    purchase(1, { tp: 'T' });
    receipt(1, 12, '2026-09-05', 1);
    receipt(2, 24, '2026-09-06', 1);
    sale(1, 3, '2026-09-10');
    sale(2, 5, '2026-09-11');
    move(1, 'out', 1, '2026-09-12', { reason: 'breakage' });
    setStock(1, 8); setStock(2, 19);
    const data = svc.getDailyRegisterData(db, '2026-09-12');
    for (const row of data.register) {
      const expected = row.opening_stock + row.purchased_today + row.exempt_in_today
        - row.sold_today - row.breakage_today - row.other_out_today;
      expect(row.closing_stock).toBeCloseTo(expected, 3);
    }
  });

  it('report generation never writes to the database', () => {
    item(1, 'Whisky', { bottle_size_ml: 750 });
    sale(1, 1, '2026-09-10');
    const count = (t) => {
      const s = db.prepare(`SELECT COUNT(*) c FROM ${t}`);
      s.step(); const c = s.getAsObject().c; s.free(); return c;
    };
    const before = {
      items: count('inventory_items'), movs: count('stock_movements'),
      purchases: count('purchases'), bills: count('bill_items'),
    };
    svc.getDailyRegisterData(db, '2026-09-10');
    svc.getChataiData(db, '2026-09-01', '2026-09-30');
    svc.getMonthlyStatementData(db, 2026, 9);
    svc.getLitreStatementData(db, 2026, 9);
    svc.getFLR4Data(db, 2026, 9);
    expect(count('inventory_items')).toBe(before.items);
    expect(count('stock_movements')).toBe(before.movs);
    expect(count('purchases')).toBe(before.purchases);
    expect(count('bill_items')).toBe(before.bills);
  });

  it('S: PDF HTML builders produce escaped, non-empty documents', () => {
    item(1, 'Whisky <script>', { bottle_size_ml: 750 });
    sale(1, 1, '2026-09-10');
    const meta = { restaurantName: 'Test & Co', licenceNumber: 'L1', licenceType: 'FL-III', district: 'Nashik', address: 'Addr' };
    const daily = svc.buildDailyPdfHtml(meta, svc.getDailyRegisterData(db, '2026-09-10'));
    const chatai = svc.buildChataiPdfHtml(meta, svc.getChataiData(db, '2026-09-01', '2026-09-30'));
    const monthly = svc.buildMonthlyPdfHtml(meta, svc.getMonthlyStatementData(db, 2026, 9));
    const litre = svc.buildLitrePdfHtml(meta, svc.getLitreStatementData(db, 2026, 9));
    const flr4 = svc.buildFlr4PdfHtml(meta, svc.getFLR4Data(db, 2026, 9));
    for (const html of [daily, chatai, monthly, litre, flr4]) {
      expect(html).toContain('<!doctype html>');
      expect(html).not.toContain('<script>');
    }
    expect(daily).toContain('Whisky &lt;script&gt;');
    expect(litre).toContain('Not a Prescribed Excise Form');
    expect(flr4).toContain('F.L.R. 4');
  });
});
