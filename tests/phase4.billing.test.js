// tests/phase4.billing.test.js
// Phase 4 — Atomic billing + single commercial stock consumption.

const { getSql, one, all } = require('./db-helpers');
const { SCHEMA } = require('../database/schema');
const { MIGRATIONS: phase1Migrations } = require('../database/phase1_foundation_migrations');
const { BillingTransactionService } = require('../services/commercial/BillingTransactionService');
const { StockService } = require('../services/stock/StockService');
const { StockConsumptionService } = require('../services/commercial/StockConsumptionService');
const { BillService } = require('../services/commercial/BillService');
const { OrderService } = require('../services/commercial/OrderService');
const { BillItemSnapshotService } = require('../services/commercial/BillItemSnapshotService');
const { IdempotencyService } = require('../services/commercial/IdempotencyService');

let SQL;

function freshDb() {
  const db = new SQL.Database();
  db.run(SCHEMA);
  for (const m of phase1Migrations) m.up(db);
  seed(db);
  return db;
}

function seed(db) {
  db.run("INSERT INTO users (id, name, email, password_hash, role) VALUES (1, 'Admin', 'admin@test.com', 'hash', 'owner')");
  db.run("INSERT INTO tables (id, table_number, floor_name, status) VALUES (1, 'T1', 'Ground', 'available')");
  db.run("INSERT INTO categories (id, name) VALUES (1, 'Food'), (2, 'Liquor')");
  db.run("INSERT INTO inventory_items (id, name, category, current_stock, store_stock, counter_stock, unit, is_liquor, bottle_size_ml) VALUES (1, 'Whisky', 'Liquor', 10, 5, 5, 'bottles', 1, 750)");
  db.run("INSERT INTO inventory_items (id, name, category, current_stock, store_stock, counter_stock, unit, is_liquor, bottle_size_ml) VALUES (2, 'Paneer', 'Food', 20, 10, 10, 'kg', 0, NULL)");
  db.run("INSERT INTO menu_items (id, name, price, category_id, inventory_item_id, peg_size_ml, is_available) VALUES (1, 'Whisky 90ml', 200, 2, 1, 90, 1)");
  db.run("INSERT INTO menu_items (id, name, price, category_id, inventory_item_id, peg_size_ml, is_available) VALUES (2, 'Paneer Tikka', 150, 1, 2, NULL, 1)");
  db.run("INSERT INTO settings (key, value) VALUES ('bill_prefix', 'B-')");
  db.run("INSERT INTO bill_sequences (prefix, next_number) VALUES ('B-', 1)");
}

function makeItems(overrides = {}) {
  return [
    {
      menu_item_id: 1,
      name: 'Whisky 90ml',
      quantity: 2,
      unit_price: 200,
      is_liquor: true,
      inventory_item_id: 1,
      peg_size_ml: 90,
      ...overrides.liquor
    },
    {
      menu_item_id: 2,
      name: 'Paneer Tikka',
      quantity: 1,
      unit_price: 150,
      is_liquor: false,
      inventory_item_id: 2,
      peg_size_ml: null,
      ...overrides.food
    }
  ];
}

function makeTotals() {
  return {
    subtotal: 550,
    food_subtotal: 150,
    liquor_subtotal: 400,
    gst_percent: 5,
    gst_amount: 7.5,
    food_gst_percent: 5,
    food_gst_amount: 7.5,
    liquor_excise_percent: 28,
    liquor_excise_amount: 112,
    discount_type: 'none',
    discount_value: 0,
    discount_amount: 0,
    // Server computes tax authoritatively: food 150*5% = 7.5, liquor
    // 400*28% = 112 (liquor is excise, not food GST). grand_total = 550+119.5.
    grand_total: 669.5
  };
}

describe('Phase 4 — Atomic Billing', () => {
  beforeAll(async () => {
    SQL = await getSql();
  });

  describe('A. successful billing transaction', () => {
    it('creates bill, bill_items, consumes counter stock, marks order billed, table billing, paid_at null', () => {
      const db = freshDb();
      const billingTx = new BillingTransactionService(db);
      const result = billingTx.generateBill({
        tableId: 1,
        userId: 1,
        items: makeItems(),
        totals: makeTotals(),
        paymentMethod: 'cash',
        createdBy: 1,
        idempotencyKey: 'test-bill-1'
      });

      expect(result.billId).toBeTruthy();
      expect(result.billNumber).toBe('B-0001');
      expect(result.orderId).toBeTruthy();

      const bill = one(db, 'SELECT * FROM bills WHERE id = ?', [result.billId]);
      expect(bill.bill_number).toBe('B-0001');
      expect(bill.paid_at).toBeNull();
      expect(bill.is_voided).toBe(0);
      expect(bill.grand_total).toBe(669.5);
      expect(bill.payment_method).toBe('cash');
      expect(bill.khata_status).toBeNull();

      const order = one(db, 'SELECT * FROM orders WHERE id = ?', [result.orderId]);
      expect(order.status).toBe('billed');

      const table = one(db, 'SELECT * FROM tables WHERE id = 1');
      expect(table.status).toBe('billing');

      const billItems = all(db, 'SELECT * FROM bill_items WHERE bill_id = ? ORDER BY id', [result.billId]);
      expect(billItems.length).toBe(2);
      expect(billItems[0].item_name_snapshot).toBe('Whisky 90ml');
      expect(billItems[0].quantity).toBe(2);
      expect(billItems[0].unit_price).toBe(200);
      expect(billItems[0].line_total).toBe(400);
      expect(billItems[0].consumed_quantity).toBeCloseTo(0.24, 5);
      expect(billItems[0].consumption_movement_id).toBeTruthy();
      expect(billItems[1].item_name_snapshot).toBe('Paneer Tikka');
      expect(billItems[1].consumed_quantity).toBe(1);

      const orderItems = all(db, 'SELECT * FROM order_items WHERE order_id = ? ORDER BY id', [result.orderId]);
      expect(orderItems.length).toBe(2);
      expect(orderItems[0].consumed_quantity).toBeCloseTo(0.24, 5);
      expect(orderItems[0].consumption_movement_id).toBeTruthy();
      expect(orderItems[1].consumed_quantity).toBe(1);

      const inv1 = one(db, 'SELECT * FROM inventory_items WHERE id = 1');
      expect(inv1.counter_stock).toBeCloseTo(4.76, 5);
      expect(inv1.store_stock).toBe(5);
      expect(inv1.current_stock).toBe(10);

      const inv2 = one(db, 'SELECT * FROM inventory_items WHERE id = 2');
      expect(inv2.counter_stock).toBe(9);
      expect(inv2.store_stock).toBe(10);
      expect(inv2.current_stock).toBe(20);

      const movements = all(db, "SELECT * FROM stock_movements WHERE reference_type='bill' AND reference_id = ?", [result.billId]);
      expect(movements.length).toBe(2);
      expect(movements[0].movement_type).toBe('out');
      expect(movements[0].bill_item_id).toBe(billItems[0].id);
      expect(movements[0].order_item_id).toBe(orderItems[0].id);
      expect(movements[0].quantity).toBeCloseTo(0.24, 5);
      expect(movements[1].bill_item_id).toBe(billItems[1].id);
      expect(movements[1].order_item_id).toBe(orderItems[1].id);
      expect(movements[1].quantity).toBe(1);

      const kotMovements = all(db, "SELECT * FROM stock_movements WHERE reference_type='kot'");
      const barMovements = all(db, "SELECT * FROM stock_movements WHERE reference_type='bar_order'");
      expect(kotMovements.length).toBe(0);
      expect(barMovements.length).toBe(0);
    });
  });

  describe('B. insufficient counter stock rollback', () => {
    it('rolls back entire transaction when counter stock is insufficient', () => {
      const db = freshDb();
      db.run('UPDATE inventory_items SET counter_stock = 0.1 WHERE id = 1');
      const billingTx = new BillingTransactionService(db);

      expect(() => billingTx.generateBill({
        tableId: 1,
        userId: 1,
        items: makeItems(),
        totals: makeTotals(),
        paymentMethod: 'cash',
        createdBy: 1,
        idempotencyKey: 'test-bill-2'
      })).toThrow(/Insufficient counter stock/);

      const bills = all(db, 'SELECT * FROM bills');
      expect(bills.length).toBe(0);
      const billItems = all(db, 'SELECT * FROM bill_items');
      expect(billItems.length).toBe(0);
      const orderItems = all(db, 'SELECT * FROM order_items');
      expect(orderItems.length).toBe(0);
      const movements = all(db, 'SELECT * FROM stock_movements');
      expect(movements.length).toBe(0);
      const orders = all(db, 'SELECT * FROM orders');
      expect(orders.length).toBe(0);
      const table = one(db, 'SELECT * FROM tables WHERE id = 1');
      expect(table.status).toBe('available');
      const inv1 = one(db, 'SELECT * FROM inventory_items WHERE id = 1');
      expect(inv1.counter_stock).toBe(0.1);
    });
  });

  describe('C. idempotency', () => {
    it('rejects duplicate idempotency key', () => {
      const db = freshDb();
      const billingTx = new BillingTransactionService(db);
      const result = billingTx.generateBill({
        tableId: 1,
        userId: 1,
        items: makeItems(),
        totals: makeTotals(),
        paymentMethod: 'cash',
        createdBy: 1,
        idempotencyKey: 'test-bill-3'
      });
      expect(result.billId).toBeTruthy();

      expect(() => billingTx.generateBill({
        tableId: 1,
        userId: 1,
        items: makeItems(),
        totals: makeTotals(),
        paymentMethod: 'cash',
        createdBy: 1,
        idempotencyKey: 'test-bill-3'
      })).toThrow(/Duplicate idempotency key/);

      const bills = all(db, 'SELECT * FROM bills');
      expect(bills.length).toBe(1);
    });
  });

  describe('D. paid_at remains null until payment', () => {
    it('generateBill does not set paid_at', () => {
      const db = freshDb();
      const billingTx = new BillingTransactionService(db);
      const result = billingTx.generateBill({
        tableId: 1,
        userId: 1,
        items: makeItems(),
        totals: makeTotals(),
        paymentMethod: 'cash',
        createdBy: 1,
        idempotencyKey: 'test-bill-4'
      });
      const bill = one(db, 'SELECT * FROM bills WHERE id = ?', [result.billId]);
      expect(bill.paid_at).toBeNull();
      expect(bill.billed_at).toBeTruthy();
    });
  });

  describe('E. bill_items immutable snapshot', () => {
    it('bill_items capture immutable snapshot of order items', () => {
      const db = freshDb();
      const billingTx = new BillingTransactionService(db);
      const result = billingTx.generateBill({
        tableId: 1,
        userId: 1,
        items: makeItems(),
        totals: makeTotals(),
        paymentMethod: 'cash',
        createdBy: 1,
        idempotencyKey: 'test-bill-5'
      });

      const billItems = all(db, 'SELECT * FROM bill_items WHERE bill_id = ?', [result.billId]);
      expect(billItems[0].item_name_snapshot).toBe('Whisky 90ml');
      expect(billItems[0].quantity).toBe(2);
      expect(billItems[0].unit_price).toBe(200);
      expect(billItems[0].line_total).toBe(400);
      expect(billItems[0].peg_size_ml).toBe(90);
      expect(billItems[0].bottle_size_ml).toBe(750);
    });
  });

  describe('F. double deduction prevention', () => {
    it('only one stock movement per bill item', () => {
      const db = freshDb();
      const billingTx = new BillingTransactionService(db);
      const result = billingTx.generateBill({
        tableId: 1,
        userId: 1,
        items: makeItems(),
        totals: makeTotals(),
        paymentMethod: 'cash',
        createdBy: 1,
        idempotencyKey: 'test-bill-6'
      });

      const billItems = all(db, 'SELECT * FROM bill_items WHERE bill_id = ?', [result.billId]);
      for (const bi of billItems) {
        const movements = all(db, 'SELECT * FROM stock_movements WHERE bill_item_id = ?', [bi.id]);
        expect(movements.length).toBe(1);
        expect(movements[0].movement_type).toBe('out');
        expect(movements[0].reference_type).toBe('bill');
        expect(movements[0].reference_id).toBe(result.billId);
      }
    });
  });

  describe('G. legacy data compatibility', () => {
    it('existing bills with paid_at remain untouched', () => {
      const db = freshDb();
      db.run("INSERT INTO orders (id, table_id, status) VALUES (99, 1, 'paid')");
      db.run("INSERT INTO bills (id, order_id, bill_number, grand_total, paid_at) VALUES (99, 99, 'B-000099', 100, '2024-01-01 12:00:00')");
      db.run("UPDATE bill_sequences SET next_number = 100 WHERE prefix = 'B-'");

      const billingTx = new BillingTransactionService(db);
      const result = billingTx.generateBill({
        tableId: 1,
        userId: 1,
        items: makeItems(),
        totals: makeTotals(),
        paymentMethod: 'cash',
        createdBy: 1,
        idempotencyKey: 'test-bill-7'
      });

      const oldBill = one(db, 'SELECT * FROM bills WHERE id = 99');
      expect(oldBill.paid_at).toBe('2024-01-01 12:00:00');
      expect(oldBill.bill_number).toBe('B-000099');

      const newBill = one(db, 'SELECT * FROM bills WHERE id = ?', [result.billId]);
      expect(newBill.bill_number).toBe('B-0100');
      expect(newBill.paid_at).toBeNull();
    });
  });

  describe('H. khata bill generation', () => {
    it('creates khata bill with pending status and no paid_at', () => {
      const db = freshDb();
      const billingTx = new BillingTransactionService(db);
      const result = billingTx.generateBill({
        tableId: 1,
        userId: 1,
        items: makeItems(),
        totals: makeTotals(),
        paymentMethod: 'khata',
        khataCustomerName: 'Ramesh',
        createdBy: 1,
        idempotencyKey: 'test-bill-8'
      });

      const bill = one(db, 'SELECT * FROM bills WHERE id = ?', [result.billId]);
      expect(bill.payment_method).toBe('khata');
      expect(bill.khata_customer_name).toBe('Ramesh');
      expect(bill.khata_status).toBe('pending');
      expect(bill.paid_at).toBeNull();
    });
  });

  describe('I. order state transitions', () => {
    it('rejects billing for already billed order', () => {
      const db = freshDb();
      const billingTx = new BillingTransactionService(db);
      const result = billingTx.generateBill({
        tableId: 1,
        userId: 1,
        items: makeItems(),
        totals: makeTotals(),
        paymentMethod: 'cash',
        createdBy: 1,
        idempotencyKey: 'test-bill-9'
      });

      expect(() => billingTx.generateBill({
        orderId: result.orderId,
        tableId: 1,
        userId: 1,
        items: makeItems(),
        totals: makeTotals(),
        paymentMethod: 'cash',
        createdBy: 1,
        idempotencyKey: 'test-bill-10'
      })).toThrow(/Bill already generated/);
    });
  });

  describe('J. stock consumption only from counter', () => {
    it('does not consume from store_stock', () => {
      const db = freshDb();
      const billingTx = new BillingTransactionService(db);
      billingTx.generateBill({
        tableId: 1,
        userId: 1,
        items: makeItems(),
        totals: makeTotals(),
        paymentMethod: 'cash',
        createdBy: 1,
        idempotencyKey: 'test-bill-11'
      });

      const inv1 = one(db, 'SELECT * FROM inventory_items WHERE id = 1');
      expect(inv1.store_stock).toBe(5);
      expect(inv1.counter_stock).toBeCloseTo(4.76, 5);
    });
  });
});
