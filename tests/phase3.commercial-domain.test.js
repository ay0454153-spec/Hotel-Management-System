const fs = require('fs');
const path = require('path');
const { getSql, one, all } = require('./db-helpers');
const { MIGRATIONS } = require('../database/phase1_foundation_migrations');
const { MIGRATIONS: PHASE5_MIGRATIONS } = require('../database/phase5_purchase_migrations');

const { OrderService, ORDER_STATES } = require('../services/commercial/OrderService');
const { BillService, BILL_STATES } = require('../services/commercial/BillService');
const { BillItemSnapshotService } = require('../services/commercial/BillItemSnapshotService');
const { StockConsumptionService } = require('../services/commercial/StockConsumptionService');
const { PaymentService } = require('../services/commercial/PaymentService');
const { ReversalService } = require('../services/commercial/ReversalService');
const { PurchaseService } = require('../services/commercial/PurchaseService');
const { BillingTransactionService } = require('../services/commercial/BillingTransactionService');
const { IdempotencyService } = require('../services/commercial/IdempotencyService');
const { CommercialDomainError } = require('../services/commercial/domain-errors');

let SQL;
let migratedData;

describe('Phase 3 Commercial Domain', () => {
  beforeAll(async () => {
    SQL = await getSql();
    const fixture = path.resolve(__dirname, 'fixtures', 'v1-production-style', 'fixture.db');
    const data = fs.readFileSync(fixture);
    const db = new SQL.Database(data);
    MIGRATIONS[0].up(db);
    for (const m of PHASE5_MIGRATIONS) m.up(db);
    require('./_fixturePatch').patchFixtureSchema(db);
    migratedData = db.export();
    db.close();
  });

  function freshDb() {
    return new SQL.Database(migratedData);
  }

  function setupOrder(db) {
    db.run("INSERT INTO orders (table_id, user_id, status) VALUES (1, 1, 'open')");
    return db.exec('SELECT last_insert_rowid() as id')[0].values[0][0];
  }

  function setupMenuItemLiquor(db, inventoryItemId, pegSizeMl, price = 100) {
    db.run('INSERT INTO menu_items (category_id, name, price, is_available, inventory_item_id, peg_size_ml) VALUES (1, ?, ?, 1, ?, ?)', ['Test Liquor', price, inventoryItemId, pegSizeMl]);
    return db.exec('SELECT last_insert_rowid() as id')[0].values[0][0];
  }

  function setupMenuItemFood(db, inventoryItemId, price = 50) {
    db.run('INSERT INTO menu_items (category_id, name, price, is_available, inventory_item_id) VALUES (2, ?, ?, 1, ?)', ['Test Food', price, inventoryItemId]);
    return db.exec('SELECT last_insert_rowid() as id')[0].values[0][0];
  }

  function setupOrderItem(db, orderId, menuItemId, itemName, quantity = 1, unitPrice = 100) {
    db.run('INSERT INTO order_items (order_id, menu_item_id, item_name, quantity, unit_price) VALUES (?, ?, ?, ?, ?)', [orderId, menuItemId, itemName, quantity, unitPrice]);
    return db.exec('SELECT last_insert_rowid() as id')[0].values[0][0];
  }

  describe('A. legal order transitions', () => {
    it('open -> kot_sent', () => {
      const db = freshDb();
      const id = setupOrder(db);
      const orderService = new OrderService(db);
      const r = orderService.transition(id, 'kot_sent');
      expect(r.status).toBe('kot_sent');
    });

    it('open -> bar_sent', () => {
      const db = freshDb();
      const id = setupOrder(db);
      const orderService = new OrderService(db);
      const r = orderService.transition(id, 'bar_sent');
      expect(r.status).toBe('bar_sent');
    });

    it('open -> billed', () => {
      const db = freshDb();
      const id = setupOrder(db);
      const orderService = new OrderService(db);
      const r = orderService.transition(id, 'billed');
      expect(r.status).toBe('billed');
    });

    it('billed -> paid', () => {
      const db = freshDb();
      const id = setupOrder(db);
      const orderService = new OrderService(db);
      orderService.transition(id, 'billed');
      const r = orderService.transition(id, 'paid');
      expect(r.status).toBe('paid');
    });
  });

  describe('B. illegal order transitions', () => {
    it('rejects paid -> open', () => {
      const db = freshDb();
      const id = setupOrder(db);
      const orderService = new OrderService(db);
      orderService.transition(id, 'billed');
      orderService.transition(id, 'paid');
      expect(() => orderService.transition(id, 'open')).toThrow();
    });

    it('rejects paid -> cancelled', () => {
      const db = freshDb();
      const id = setupOrder(db);
      const orderService = new OrderService(db);
      orderService.transition(id, 'billed');
      orderService.transition(id, 'paid');
      expect(() => orderService.transition(id, 'cancelled')).toThrow();
    });

    it('rejects voided -> paid', () => {
      const db = freshDb();
      const id = setupOrder(db);
      const orderService = new OrderService(db);
      orderService.transition(id, 'billed');
      orderService.transition(id, 'voided');
      expect(() => orderService.transition(id, 'paid')).toThrow();
    });

    it('rejects cancelled -> paid', () => {
      const db = freshDb();
      const id = setupOrder(db);
      const orderService = new OrderService(db);
      orderService.transition(id, 'cancelled');
      expect(() => orderService.transition(id, 'paid')).toThrow();
    });
  });

  describe('C. bill state transitions', () => {
    it('unpaid -> paid', () => {
      const db = freshDb();
      const orderService = new OrderService(db);
      const billService = new BillService(db);
      const paymentService = new PaymentService(db);
      const id = setupOrder(db);
      orderService.transition(id, 'billed');
      const number = billService.allocateNextBillNumber('B-');
      const bill = billService.createBill({ orderId: id, billNumber: number, grandTotal: 100 });
      paymentService.payBill({ billId: bill.billId, amount: 100 });
      expect(billService.getBillState(bill.billId)).toBe('paid');
    });

    it('unpaid -> partially_paid', () => {
      const db = freshDb();
      const orderService = new OrderService(db);
      const billService = new BillService(db);
      const paymentService = new PaymentService(db);
      const id = setupOrder(db);
      orderService.transition(id, 'billed');
      const number = billService.allocateNextBillNumber('B-');
      const bill = billService.createBill({ orderId: id, billNumber: number, grandTotal: 100 });
      paymentService.payBill({ billId: bill.billId, amount: 40 });
      expect(billService.getBillState(bill.billId)).toBe('partially_paid');
    });

    it('unpaid -> voided', () => {
      const db = freshDb();
      const orderService = new OrderService(db);
      const billService = new BillService(db);
      const id = setupOrder(db);
      orderService.transition(id, 'billed');
      const number = billService.allocateNextBillNumber('B-');
      const bill = billService.createBill({ orderId: id, billNumber: number, grandTotal: 100 });
      billService.voidBill(bill.billId);
      expect(billService.getBillState(bill.billId)).toBe('voided');
    });
  });

  describe('D. bill cannot receive payment when voided', () => {
    it('rejects payment on voided bill', () => {
      const db = freshDb();
      const orderService = new OrderService(db);
      const billService = new BillService(db);
      const paymentService = new PaymentService(db);
      const id = setupOrder(db);
      orderService.transition(id, 'billed');
      const number = billService.allocateNextBillNumber('B-');
      const bill = billService.createBill({ orderId: id, billNumber: number, grandTotal: 100 });
      billService.voidBill(bill.billId);
      expect(() => paymentService.payBill({ billId: bill.billId, amount: 100 })).toThrow();
    });
  });

  describe('E. bill cannot be paid twice', () => {
    it('rejects overpayment', () => {
      const db = freshDb();
      const orderService = new OrderService(db);
      const billService = new BillService(db);
      const paymentService = new PaymentService(db);
      const id = setupOrder(db);
      orderService.transition(id, 'billed');
      const number = billService.allocateNextBillNumber('B-');
      const bill = billService.createBill({ orderId: id, billNumber: number, grandTotal: 100 });
      paymentService.payBill({ billId: bill.billId, amount: 100 });
      expect(() => paymentService.payBill({ billId: bill.billId, amount: 1 })).toThrow();
    });
  });

  describe('F. payment cannot exceed bill total', () => {
    it('rejects amount above total', () => {
      const db = freshDb();
      const orderService = new OrderService(db);
      const billService = new BillService(db);
      const paymentService = new PaymentService(db);
      const id = setupOrder(db);
      orderService.transition(id, 'billed');
      const number = billService.allocateNextBillNumber('B-');
      const bill = billService.createBill({ orderId: id, billNumber: number, grandTotal: 100 });
      expect(() => paymentService.payBill({ billId: bill.billId, amount: 101 })).toThrow();
    });
  });

  describe('G. bill item snapshot immutability', () => {
    it('snapshot values remain after menu price change', () => {
      const db = freshDb();
      const orderService = new OrderService(db);
      const billService = new BillService(db);
      const snapshotService = new BillItemSnapshotService(db);
      const id = setupOrder(db);
      orderService.transition(id, 'billed');
      const number = billService.allocateNextBillNumber('B-');
      const bill = billService.createBill({ orderId: id, billNumber: number, grandTotal: 200 });
      const menuItemId = setupMenuItemFood(db, 2, 50);
      const snapId = snapshotService.createSnapshot({
        billId: bill.billId,
        orderItemId: 1,
        menuItemId,
        inventoryItemId: 2,
        itemNameSnapshot: 'Food Snap',
        quantity: 2,
        unitPrice: 50,
        lineTotal: 100
      });
      db.run('UPDATE menu_items SET price = 999 WHERE id = ?', [menuItemId]);
      const row = one(db, 'SELECT unit_price, line_total FROM bill_items WHERE id = ?', [snapId]);
      expect(row.unit_price).toBe(50);
      expect(row.line_total).toBe(100);
    });
  });

  describe('H. liquor consumption calculation', () => {
    it('30ml peg from 750ml = 0.04', () => {
      const db = freshDb();
      db.run('UPDATE inventory_items SET store_stock=100, counter_stock=10, current_stock=110 WHERE id=1');
      const orderService = new OrderService(db);
      const billService = new BillService(db);
      const snapshotService = new BillItemSnapshotService(db);
      const consumptionService = new StockConsumptionService(db);
      const id = setupOrder(db);
      orderService.transition(id, 'billed');
      const number = billService.allocateNextBillNumber('B-');
      const bill = billService.createBill({ orderId: id, billNumber: number, grandTotal: 100 });
      const menuItemId = setupMenuItemLiquor(db, 1, 30);
      const orderItemId = setupOrderItem(db, id, menuItemId, 'Test', 1, 100);
      const snapId = snapshotService.createSnapshot({
        billId: bill.billId,
        orderItemId,
        menuItemId,
        inventoryItemId: 1,
        itemNameSnapshot: 'Royal Stag 30ml',
        quantity: 1,
        unitPrice: 100,
        lineTotal: 100,
        pegSizeMl: 30,
        bottleSizeMl: 750
      });
      const r = consumptionService.consumeForBillItem(snapId);
      expect(r.consumedQuantity).toBeCloseTo(0.04, 10);
    });

    it('60ml peg from 750ml = 0.08', () => {
      const db = freshDb();
      db.run('UPDATE inventory_items SET store_stock=100, counter_stock=10, current_stock=110 WHERE id=1');
      const orderService = new OrderService(db);
      const billService = new BillService(db);
      const snapshotService = new BillItemSnapshotService(db);
      const consumptionService = new StockConsumptionService(db);
      const id = setupOrder(db);
      orderService.transition(id, 'billed');
      const number = billService.allocateNextBillNumber('B-');
      const bill = billService.createBill({ orderId: id, billNumber: number, grandTotal: 100 });
      const menuItemId = setupMenuItemLiquor(db, 1, 60);
      const orderItemId = setupOrderItem(db, id, menuItemId, 'Test', 1, 100);
      const snapId = snapshotService.createSnapshot({
        billId: bill.billId,
        orderItemId,
        menuItemId,
        inventoryItemId: 1,
        itemNameSnapshot: 'Royal Stag 60ml',
        quantity: 1,
        unitPrice: 100,
        lineTotal: 100,
        pegSizeMl: 60,
        bottleSizeMl: 750
      });
      const r = consumptionService.consumeForBillItem(snapId);
      expect(r.consumedQuantity).toBeCloseTo(0.08, 10);
    });
  });

  describe('I. 90ml / 180ml examples', () => {
    it('90ml peg from 750ml = 0.12', () => {
      const db = freshDb();
      db.run('UPDATE inventory_items SET store_stock=100, counter_stock=10, current_stock=110 WHERE id=1');
      const snapshotService = new BillItemSnapshotService(db);
      const consumptionService = new StockConsumptionService(db);
      const db2 = db;
      const orderService = new OrderService(db2);
      const billService = new BillService(db2);
      const id = setupOrder(db2);
      orderService.transition(id, 'billed');
      const number = billService.allocateNextBillNumber('B-');
      const bill = billService.createBill({ orderId: id, billNumber: number, grandTotal: 100 });
      const snapId = snapshotService.createSnapshot({
        billId: bill.billId,
        orderItemId: 1,
        menuItemId: 1,
        inventoryItemId: 1,
        itemNameSnapshot: '90ml',
        quantity: 1,
        unitPrice: 100,
        lineTotal: 100,
        pegSizeMl: 90,
        bottleSizeMl: 750
      });
      const r = consumptionService.consumeForBillItem(snapId);
      expect(r.consumedQuantity).toBeCloseTo(0.12, 10);
    });

    it('180ml peg from 750ml = 0.24', () => {
      const db = freshDb();
      db.run('UPDATE inventory_items SET store_stock=100, counter_stock=10, current_stock=110 WHERE id=1');
      const snapshotService = new BillItemSnapshotService(db);
      const consumptionService = new StockConsumptionService(db);
      const orderService = new OrderService(db);
      const billService = new BillService(db);
      const id = setupOrder(db);
      orderService.transition(id, 'billed');
      const number = billService.allocateNextBillNumber('B-');
      const bill = billService.createBill({ orderId: id, billNumber: number, grandTotal: 100 });
      const snapId = snapshotService.createSnapshot({
        billId: bill.billId,
        orderItemId: 1,
        menuItemId: 1,
        inventoryItemId: 1,
        itemNameSnapshot: '180ml',
        quantity: 1,
        unitPrice: 100,
        lineTotal: 100,
        pegSizeMl: 180,
        bottleSizeMl: 750
      });
      const r = consumptionService.consumeForBillItem(snapId);
      expect(r.consumedQuantity).toBeCloseTo(0.24, 10);
    });
  });

  describe('J. invalid peg rejection', () => {
    it('rejects zero peg', () => {
      const db = freshDb();
      db.run('UPDATE inventory_items SET store_stock=100, counter_stock=10, current_stock=110 WHERE id=1');
      const snapshotService = new BillItemSnapshotService(db);
      const consumptionService = new StockConsumptionService(db);
      const orderService = new OrderService(db);
      const billService = new BillService(db);
      const id = setupOrder(db);
      orderService.transition(id, 'billed');
      const number = billService.allocateNextBillNumber('B-');
      const bill = billService.createBill({ orderId: id, billNumber: number, grandTotal: 100 });
      const snapId = snapshotService.createSnapshot({
        billId: bill.billId,
        orderItemId: 1,
        menuItemId: 1,
        inventoryItemId: 1,
        itemNameSnapshot: 'Bad Peg',
        quantity: 1,
        unitPrice: 100,
        lineTotal: 100,
        pegSizeMl: 0,
        bottleSizeMl: 750
      });
      expect(() => consumptionService.consumeForBillItem(snapId)).toThrow();
    });
  });

  describe('K. invalid bottle size rejection', () => {
    it('rejects zero bottle size', () => {
      const db = freshDb();
      db.run('UPDATE inventory_items SET store_stock=100, counter_stock=10, current_stock=110 WHERE id=1');
      const snapshotService = new BillItemSnapshotService(db);
      const consumptionService = new StockConsumptionService(db);
      const orderService = new OrderService(db);
      const billService = new BillService(db);
      const id = setupOrder(db);
      orderService.transition(id, 'billed');
      const number = billService.allocateNextBillNumber('B-');
      const bill = billService.createBill({ orderId: id, billNumber: number, grandTotal: 100 });
      const snapId = snapshotService.createSnapshot({
        billId: bill.billId,
        orderItemId: 1,
        menuItemId: 1,
        inventoryItemId: 1,
        itemNameSnapshot: 'Bad Bottle',
        quantity: 1,
        unitPrice: 100,
        lineTotal: 100,
        pegSizeMl: 60,
        bottleSizeMl: 0
      });
      expect(() => consumptionService.consumeForBillItem(snapId)).toThrow();
    });
  });

  describe('L. zero quantity rejection', () => {
    it('rejects zero quantity consumption', () => {
      const db = freshDb();
      db.run('UPDATE inventory_items SET store_stock=100, counter_stock=10, current_stock=110 WHERE id=1');
      const snapshotService = new BillItemSnapshotService(db);
      const consumptionService = new StockConsumptionService(db);
      const orderService = new OrderService(db);
      const billService = new BillService(db);
      const id = setupOrder(db);
      orderService.transition(id, 'billed');
      const number = billService.allocateNextBillNumber('B-');
      const bill = billService.createBill({ orderId: id, billNumber: number, grandTotal: 100 });
      const snapId = snapshotService.createSnapshot({
        billId: bill.billId,
        orderItemId: 1,
        menuItemId: 1,
        inventoryItemId: 1,
        itemNameSnapshot: 'Zero Qty',
        quantity: 0,
        unitPrice: 100,
        lineTotal: 0,
        pegSizeMl: 60,
        bottleSizeMl: 750
      });
      expect(() => consumptionService.consumeForBillItem(snapId)).toThrow();
    });
  });

  describe('M. duplicate consumption rejection', () => {
    it('rejects consuming same bill item twice', () => {
      const db = freshDb();
      db.run('UPDATE inventory_items SET store_stock=100, counter_stock=10, current_stock=110 WHERE id=2');
      const snapshotService = new BillItemSnapshotService(db);
      const consumptionService = new StockConsumptionService(db);
      const orderService = new OrderService(db);
      const billService = new BillService(db);
      const id = setupOrder(db);
      orderService.transition(id, 'billed');
      const number = billService.allocateNextBillNumber('B-');
      const bill = billService.createBill({ orderId: id, billNumber: number, grandTotal: 100 });
      const menuItemId = setupMenuItemFood(db, 2);
      const orderItemId = setupOrderItem(db, id, menuItemId, 'Food', 1, 50);
      const snapId = snapshotService.createSnapshot({
        billId: bill.billId,
        orderItemId,
        menuItemId,
        inventoryItemId: 2,
        itemNameSnapshot: 'Food',
        quantity: 1,
        unitPrice: 50,
        lineTotal: 50
      });
      consumptionService.consumeForBillItem(snapId);
      expect(() => consumptionService.consumeForBillItem(snapId)).toThrow();
    });
  });

  describe('N. StockConsumptionService calls StockService correctly', () => {
    it('creates out movement linked to bill item', () => {
      const db = freshDb();
      db.run('UPDATE inventory_items SET store_stock=100, counter_stock=10, current_stock=110 WHERE id=2');
      const snapshotService = new BillItemSnapshotService(db);
      const consumptionService = new StockConsumptionService(db);
      const orderService = new OrderService(db);
      const billService = new BillService(db);
      const id = setupOrder(db);
      orderService.transition(id, 'billed');
      const number = billService.allocateNextBillNumber('B-');
      const bill = billService.createBill({ orderId: id, billNumber: number, grandTotal: 100 });
      const menuItemId = setupMenuItemFood(db, 2);
      const orderItemId = setupOrderItem(db, id, menuItemId, 'Food', 1, 50);
      const snapId = snapshotService.createSnapshot({
        billId: bill.billId,
        orderItemId,
        menuItemId,
        inventoryItemId: 2,
        itemNameSnapshot: 'Food',
        quantity: 1,
        unitPrice: 50,
        lineTotal: 50
      });
      const pre = one(db, 'SELECT COALESCE(MAX(id),0) as m FROM stock_movements').m;
      consumptionService.consumeForBillItem(snapId);
      const m = one(db, "SELECT * FROM stock_movements WHERE id > ? AND movement_type='out'", [pre]);
      expect(m.bill_item_id).toBe(snapId);
      expect(m.reference_type).toBe('bill');
      expect(m.reference_id).toBe(bill.billId);
    });
  });

  describe('O. insufficient stock is non-blocking', () => {
    it('consumption completes and counter stock goes negative', () => {
      const db = freshDb();
      db.run('UPDATE inventory_items SET store_stock=100, counter_stock=0.01, current_stock=100.01 WHERE id=1');
      const snapshotService = new BillItemSnapshotService(db);
      const consumptionService = new StockConsumptionService(db);
      const orderService = new OrderService(db);
      const billService = new BillService(db);
      const id = setupOrder(db);
      orderService.transition(id, 'billed');
      const number = billService.allocateNextBillNumber('B-');
      const bill = billService.createBill({ orderId: id, billNumber: number, grandTotal: 100 });
      const snapId = snapshotService.createSnapshot({
        billId: bill.billId,
        orderItemId: 1,
        menuItemId: 1,
        inventoryItemId: 1,
        itemNameSnapshot: 'Too much',
        quantity: 1,
        unitPrice: 100,
        lineTotal: 100,
        pegSizeMl: 60,
        bottleSizeMl: 750
      });
      // Non-blocking contract: a shortfall is logged, never blocks the sale.
      const r = consumptionService.consumeForBillItem(snapId);
      expect(r.via).toBe('counter');
      expect(r.consumedQuantity).toBeCloseTo(0.08, 5);
      const item = one(db, 'SELECT counter_stock FROM inventory_items WHERE id=1');
      expect(item.counter_stock).toBeCloseTo(-0.07, 5);
    });
  });

  describe('P. reversal contract', () => {
    it('reverses an out movement preserving original and creating IN reversal', () => {
      const db = freshDb();
      db.run('UPDATE inventory_items SET store_stock=100, counter_stock=10, current_stock=110 WHERE id=1');
      const { StockService } = require('../services/stock/StockService');
      const stockService = new StockService(db);
      const reversalService = new ReversalService(db);
      const pre = one(db, 'SELECT COALESCE(MAX(id),0) as m FROM stock_movements').m;
      const consume = stockService.consumeFromCounter({ inventoryItemId: 1, quantity: 2, referenceType: 'bill', referenceId: 1 });
      const original = one(db, 'SELECT * FROM stock_movements WHERE id = ?', [consume.movementId]);
      const rev = reversalService.reverseMovement(original.id);
      const reversed = one(db, 'SELECT * FROM stock_movements WHERE id = ?', [rev.newMovementId]);
      expect(reversed.movement_type).toBe('in');
      expect(reversed.is_reversal).toBe(1);
      expect(reversed.related_movement_id).toBe(original.id);
      expect(reversed.reversal_group_id).toBe(rev.groupId);
      const still = one(db, 'SELECT * FROM stock_movements WHERE id = ?', [original.id]);
      expect(Number(still.is_reversal)).toBe(0);
      expect(still.related_movement_id).toBeNull();
    });
  });

  describe('Q. double reversal rejection', () => {
    it('rejects reversing the same movement twice', () => {
      const db = freshDb();
      db.run('UPDATE inventory_items SET store_stock=100, counter_stock=10, current_stock=110 WHERE id=1');
      const { StockService } = require('../services/stock/StockService');
      const stockService = new StockService(db);
      const reversalService = new ReversalService(db);
      const consume = stockService.consumeFromCounter({ inventoryItemId: 1, quantity: 1 });
      reversalService.reverseMovement(consume.movementId);
      expect(() => reversalService.reverseMovement(consume.movementId)).toThrow();
    });
  });

  describe('R. original movement remains untouched', () => {
    it('original quantity and type unchanged after reversal', () => {
      const db = freshDb();
      db.run('UPDATE inventory_items SET store_stock=100, counter_stock=10, current_stock=110 WHERE id=1');
      const { StockService } = require('../services/stock/StockService');
      const stockService = new StockService(db);
      const reversalService = new ReversalService(db);
      const consume = stockService.consumeFromCounter({ inventoryItemId: 1, quantity: 1.5 });
      const original = one(db, 'SELECT * FROM stock_movements WHERE id = ?', [consume.movementId]);
      reversalService.reverseMovement(original.id);
      const after = one(db, 'SELECT * FROM stock_movements WHERE id = ?', [original.id]);
      expect(after.quantity).toBe(original.quantity);
      expect(after.movement_type).toBe(original.movement_type);
      expect(after.is_reversal).toBe(original.is_reversal);
    });
  });

  describe('S. historical negative stock remains untouched', () => {
    it('consumption fails on negative opening counter stock and does not normalize', () => {
      const db = freshDb();
      db.run('UPDATE inventory_items SET store_stock=100, counter_stock=-3, current_stock=97 WHERE id=1');
      const { StockService } = require('../services/stock/StockService');
      const stockService = new StockService(db);
      expect(() => stockService.consumeFromCounter({ inventoryItemId: 1, quantity: 1 })).toThrow();
      const item = one(db, 'SELECT store_stock, counter_stock, current_stock FROM inventory_items WHERE id=1');
      expect(item.store_stock).toBe(100);
      expect(item.counter_stock).toBe(-3);
      expect(item.current_stock).toBe(97);
    });
  });

  describe('T. current_stock is never authoritative', () => {
    it('StockConsumption uses store+counter not current_stock', () => {
      const db = freshDb();
      db.run('UPDATE inventory_items SET store_stock=10, counter_stock=1, current_stock=999 WHERE id=2');
      const snapshotService = new BillItemSnapshotService(db);
      const consumptionService = new StockConsumptionService(db);
      const orderService = new OrderService(db);
      const billService = new BillService(db);
      const id = setupOrder(db);
      orderService.transition(id, 'billed');
      const number = billService.allocateNextBillNumber('B-');
      const bill = billService.createBill({ orderId: id, billNumber: number, grandTotal: 100 });
      const menuItemId = setupMenuItemFood(db, 2);
      const orderItemId = setupOrderItem(db, id, menuItemId, 'Food', 2, 50);
      const snapId = snapshotService.createSnapshot({
        billId: bill.billId,
        orderItemId,
        menuItemId,
        inventoryItemId: 2,
        itemNameSnapshot: 'Food',
        quantity: 2,
        unitPrice: 50,
        lineTotal: 100
      });
      // Food item deducts store_stock; current_stock is re-synced to
      // store+counter (the stale 999 is repaired, never read).
      const r = consumptionService.consumeForBillItem(snapId);
      expect(r.via).toBe('store');
      const item = one(db, 'SELECT store_stock, counter_stock, current_stock FROM inventory_items WHERE id=2');
      expect(item.store_stock).toBe(8);
      expect(item.counter_stock).toBe(1);
      expect(item.current_stock).toBe(9);
    });
  });

  describe('U. bill sequence contract', () => {
    it('numbers are sequential and unique', () => {
      const db = freshDb();
      const billService = new BillService(db);
      const a = billService.allocateNextBillNumber('B-');
      const b = billService.allocateNextBillNumber('B-');
      expect(b).not.toBe(a);
      expect(Number(b.replace('B-', ''))).toBe(Number(a.replace('B-', '')) + 1);
    });
  });

  describe('V. future bill number uniqueness', () => {
    it('createBill with duplicate number fails', () => {
      const db = freshDb();
      const orderService = new OrderService(db);
      const billService = new BillService(db);
      const id = setupOrder(db);
      orderService.transition(id, 'billed');
      const number = 'B-000010';
      db.run('INSERT INTO bill_sequences (prefix, next_number) VALUES (?, 11)', ['B-']);
      billService.createBill({ orderId: id, billNumber: number, grandTotal: 100 });
      expect(() => billService.createBill({ orderId: id, billNumber: number, grandTotal: 100 })).toThrow();
    });
  });

  describe('W. idempotency contract', () => {
    it('duplicate idempotency key rejected for billing', () => {
      const db = freshDb();
      db.run('UPDATE inventory_items SET store_stock=100, counter_stock=10, current_stock=110 WHERE id=2');
      const billingTx = new BillingTransactionService(db);
      const id = setupOrder(db);
      const menuItemId = setupMenuItemFood(db, 2);
      const orderItemId = setupOrderItem(db, id, menuItemId, 'Food', 1, 50);
      const key = 'idem-001';
      billingTx.createBillFromOrder({
        orderId: id,
        idempotencyKey: key,
        billItems: [{
          orderItemId,
          menuItemId,
          inventoryItemId: 2,
          itemNameSnapshot: 'Food',
          quantity: 1,
          unitPrice: 50,
          lineTotal: 50
        }]
      });
      expect(() => billingTx.createBillFromOrder({
        orderId: id,
        idempotencyKey: key,
        billItems: []
      })).toThrow();
    });
  });

  describe('X. purchase domain contract', () => {
    it('confirmed purchase adds to store and can be cancelled with exact reversal', () => {
      const db = freshDb();
      db.run('UPDATE inventory_items SET store_stock=10, counter_stock=0, current_stock=10 WHERE id=2');
      const purchaseService = new PurchaseService(db);
      db.run("INSERT INTO purchases (supplier_id, status) VALUES (1, 'draft')");
      const purchaseId = db.exec('SELECT last_insert_rowid() as id')[0].values[0][0];
      db.run('INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount) VALUES (?, 2, ?, 5, ?, 10, 0, 50)', [purchaseId, 'Food Item', 'units']);
      const itemId = db.exec('SELECT last_insert_rowid() as id')[0].values[0][0];
      const before = one(db, 'SELECT store_stock FROM inventory_items WHERE id=2');
      purchaseService.confirmPurchase(purchaseId);
      const mid = one(db, 'SELECT store_stock FROM inventory_items WHERE id=2');
      expect(mid.store_stock).toBe(before.store_stock + 5);
      // Phase 5: reference_id = purchase.id, purchase_item_id = purchase_items.id
      const m = one(db, "SELECT id FROM stock_movements WHERE reference_type='purchase' AND reference_id=? AND purchase_item_id=? AND movement_type='in'", [purchaseId, itemId]);
      if (!m || !m.id) throw new Error('Purchase stock movement not found');
      purchaseService.cancelConfirmedPurchase(purchaseId);
      const after = one(db, 'SELECT store_stock FROM inventory_items WHERE id=2');
      expect(after.store_stock).toBe(before.store_stock);
      const rev = one(db, 'SELECT * FROM stock_movements WHERE related_movement_id = ? AND is_reversal = 1', [m.id]);
      expect(rev).not.toBeNull();
      expect(rev.movement_type).toBe('out');
    });
  });

  describe('Y. V1 fixture remains readable', () => {
    it('all original V1 tables are present after migration', () => {
      const db = freshDb();
      const tables = all(db, "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name");
      const names = tables.map(t => t.name);
      expect(names).toContain('bills');
      expect(names).toContain('bill_items');
      expect(names).toContain('payments');
      expect(names).toContain('purchases');
      expect(names).toContain('stock_movements');
    });
  });

  describe('transaction failure atomicity', () => {
    it('stock shortfall does not roll back the bill (non-blocking consumption)', () => {
      const db = freshDb();
      db.run('UPDATE inventory_items SET store_stock=100, counter_stock=0.001, current_stock=100.001 WHERE id=1');
      const billingTx = new BillingTransactionService(db);
      const id = setupOrder(db);
      const menuItemId = setupMenuItemLiquor(db, 1, 60);
      const orderItemId = setupOrderItem(db, id, menuItemId, 'Liquor', 1, 100);
      const preBills = one(db, 'SELECT COUNT(*) as c FROM bills').c;
      const preItems = one(db, 'SELECT COUNT(*) as c FROM bill_items').c;
      const preMove = one(db, 'SELECT COALESCE(MAX(id),0) as m FROM stock_movements').m;

      // Consumption is deliberately non-blocking: the bill completes and the
      // counter goes negative rather than rolling back the sale.
      const res = billingTx.createBillFromOrder({
        orderId: id,
        idempotencyKey: 'tx-fail-1',
        billItems: [{
          orderItemId,
          menuItemId,
          inventoryItemId: 1,
          itemNameSnapshot: 'Liquor 60ml',
          quantity: 1,
          unitPrice: 100,
          lineTotal: 100,
          pegSizeMl: 60,
          bottleSizeMl: 750
        }]
      });

      expect(res.billId).toBeTruthy();
      const postBills = one(db, 'SELECT COUNT(*) as c FROM bills').c;
      const postItems = one(db, 'SELECT COUNT(*) as c FROM bill_items').c;
      const postMove = one(db, 'SELECT COALESCE(MAX(id),0) as m FROM stock_movements').m;

      expect(postBills).toBe(preBills + 1);
      expect(postItems).toBe(preItems + 1);
      expect(postMove).toBeGreaterThan(preMove);
      const item = one(db, 'SELECT counter_stock FROM inventory_items WHERE id=1');
      expect(item.counter_stock).toBeCloseTo(-0.079, 5);
    });
  });

  describe('persistence', () => {
    it('domain records survive export and reload', () => {
      const db = freshDb();
      const orderService = new OrderService(db);
      const billService = new BillService(db);
      const paymentService = new PaymentService(db);
      const id = setupOrder(db);
      orderService.transition(id, 'billed');
      const number = billService.allocateNextBillNumber('B-');
      const bill = billService.createBill({ orderId: id, billNumber: number, grandTotal: 100 });
      paymentService.payBill({ billId: bill.billId, amount: 100 });

      const persisted = db.export();
      const db2 = new SQL.Database(persisted);
      const paymentService2 = new PaymentService(db2);
      expect(paymentService2.getBillState(bill.billId)).toBe('paid');
      const order = one(db2, 'SELECT status FROM orders WHERE id = ?', [id]);
      expect(order.status).toBe('billed');
    });
  });
});
