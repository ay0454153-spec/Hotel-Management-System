const fs = require('fs');
const path = require('path');
const { StockService } = require('../services/stock/StockService');
const { getSql, one, all } = require('./db-helpers');
const { MIGRATIONS } = require('../database/phase1_foundation_migrations');
const { MIGRATIONS: PHASE5_MIGRATIONS } = require('../database/phase5_purchase_migrations');

let SQL;
let migratedData;

describe('StockService', () => {
  beforeAll(async () => {
    SQL = await getSql();
    const fixture = path.resolve(__dirname, 'fixtures', 'v1-production-style', 'fixture.db');
    const data = fs.readFileSync(fixture);
    const db = new SQL.Database(data);
    MIGRATIONS[0].up(db);
    for (const m of PHASE5_MIGRATIONS) m.up(db);
    migratedData = db.export();
    db.close();
  });

  function freshDb() {
    return new SQL.Database(migratedData);
  }

  function setupItem(db, id, { store, counter, current }) {
    db.run('UPDATE inventory_items SET store_stock=?, counter_stock=?, current_stock=? WHERE id=?', [store, counter, current, id]);
    const preMax = one(db, 'SELECT COALESCE(MAX(id), 0) as m FROM stock_movements').m;
    return { db, service: new StockService(db), id, preMax };
  }

  it('A. consumeFromCounter succeeds and only consumes counter stock', () => {
    const { db, service, id, preMax } = setupItem(freshDb(), 1, { store: 100, counter: 10, current: 110 });
    const result = service.consumeFromCounter({ inventoryItemId: id, quantity: 3 });

    expect(result.storeStock).toBe(100);
    expect(result.counterStock).toBe(7);
    expect(result.logicalStock).toBe(107);

    const item = one(db, 'SELECT store_stock, counter_stock FROM inventory_items WHERE id=?', [id]);
    expect(item.store_stock).toBe(100);
    expect(item.counter_stock).toBe(7);

    const moves = one(db, "SELECT COUNT(*) as c FROM stock_movements WHERE inventory_item_id=? AND movement_type='out' AND id > ?", [id, preMax]);
    expect(moves.c).toBe(1);
  });

  it('B. consumeFromCounter fails when counter stock insufficient and rolls back', () => {
    const { db, service, id, preMax } = setupItem(freshDb(), 1, { store: 100, counter: 2, current: 102 });

    expect(() => service.consumeFromCounter({ inventoryItemId: id, quantity: 3 })).toThrow();

    const item = one(db, 'SELECT store_stock, counter_stock FROM inventory_items WHERE id=?', [id]);
    expect(item.store_stock).toBe(100);
    expect(item.counter_stock).toBe(2);

    const moves = one(db, "SELECT COUNT(*) as c FROM stock_movements WHERE inventory_item_id=? AND movement_type='out' AND id > ?", [id, preMax]);
    expect(moves.c).toBe(0);
  });

  it('C. consumeFromCounter never uses store stock', () => {
    const { db, service, id } = setupItem(freshDb(), 1, { store: 100, counter: 2, current: 999 });

    expect(() => service.consumeFromCounter({ inventoryItemId: id, quantity: 3 })).toThrow();

    const item = one(db, 'SELECT store_stock, counter_stock FROM inventory_items WHERE id=?', [id]);
    expect(item.store_stock).toBe(100);
    expect(item.counter_stock).toBe(2);
  });

  it('D. consumeFromCounter succeeds with exact counter stock', () => {
    const { db, service, id } = setupItem(freshDb(), 1, { store: 100, counter: 5, current: 105 });
    const result = service.consumeFromCounter({ inventoryItemId: id, quantity: 5 });

    expect(result.counterStock).toBe(0);
    expect(result.storeStock).toBe(100);
  });

  it('E. zero quantity is rejected', () => {
    const { service, id } = setupItem(freshDb(), 1, { store: 100, counter: 10, current: 110 });
    expect(() => service.consumeFromCounter({ inventoryItemId: id, quantity: 0 })).toThrow();
  });

  it('F. negative quantity is rejected', () => {
    const { service, id } = setupItem(freshDb(), 1, { store: 100, counter: 10, current: 110 });
    expect(() => service.consumeFromCounter({ inventoryItemId: id, quantity: -1 })).toThrow();
  });

  it('G. missing inventory item is rejected', () => {
    const db = freshDb();
    const service = new StockService(db);
    expect(() => service.consumeFromCounter({ inventoryItemId: 99999, quantity: 1 })).toThrow();
  });

  it('H. addToStore increases store stock and creates one IN movement', () => {
    const { db, service, id, preMax } = setupItem(freshDb(), 1, { store: 10, counter: 5, current: 15 });
    const result = service.addToStore({ inventoryItemId: id, quantity: 5 });

    expect(result.storeStock).toBe(15);
    expect(result.counterStock).toBe(5);
    expect(result.logicalStock).toBe(20);

    const moves = one(db, "SELECT COUNT(*) as c FROM stock_movements WHERE inventory_item_id=? AND movement_type='in' AND id > ?", [id, preMax]);
    expect(moves.c).toBe(1);
  });

  it('I. issueToCounter moves stock from store to counter and preserves logical total', () => {
    const { db, service, id, preMax } = setupItem(freshDb(), 1, { store: 50, counter: 10, current: 60 });
    const result = service.issueToCounter({ inventoryItemId: id, quantity: 5 });

    expect(result.storeStock).toBe(45);
    expect(result.counterStock).toBe(15);
    expect(result.logicalStock).toBe(60);

    const moves = one(db, "SELECT COUNT(*) as c FROM stock_movements WHERE inventory_item_id=? AND movement_type='issue_to_counter' AND id > ?", [id, preMax]);
    expect(moves.c).toBe(1);
  });

  it('J. issueToCounter fails when store stock insufficient and rolls back', () => {
    const { db, service, id } = setupItem(freshDb(), 1, { store: 2, counter: 10, current: 12 });

    expect(() => service.issueToCounter({ inventoryItemId: id, quantity: 3 })).toThrow();

    const item = one(db, 'SELECT store_stock, counter_stock FROM inventory_items WHERE id=?', [id]);
    expect(item.store_stock).toBe(2);
    expect(item.counter_stock).toBe(10);
  });

  it('K. returnToStore moves stock from counter to store and preserves logical total', () => {
    const { db, service, id, preMax } = setupItem(freshDb(), 1, { store: 40, counter: 15, current: 55 });
    const result = service.returnToStore({ inventoryItemId: id, quantity: 5 });

    expect(result.storeStock).toBe(45);
    expect(result.counterStock).toBe(10);
    expect(result.logicalStock).toBe(55);

    const moves = one(db, "SELECT COUNT(*) as c FROM stock_movements WHERE inventory_item_id=? AND movement_type='return_to_store' AND id > ?", [id, preMax]);
    expect(moves.c).toBe(1);
  });

  it('L. returnToStore fails when counter stock insufficient and rolls back', () => {
    const { db, service, id } = setupItem(freshDb(), 1, { store: 40, counter: 2, current: 42 });

    expect(() => service.returnToStore({ inventoryItemId: id, quantity: 3 })).toThrow();

    const item = one(db, 'SELECT store_stock, counter_stock FROM inventory_items WHERE id=?', [id]);
    expect(item.store_stock).toBe(40);
    expect(item.counter_stock).toBe(2);
  });

  it('M. adjustment positive works', () => {
    const { db, service, id, preMax } = setupItem(freshDb(), 1, { store: 10, counter: 5, current: 15 });
    const result = service.adjustStock({ inventoryItemId: id, field: 'counter', delta: 2 });

    expect(result.counterStock).toBe(7);
    expect(result.storeStock).toBe(10);

    const moves = one(db, "SELECT COUNT(*) as c FROM stock_movements WHERE inventory_item_id=? AND movement_type='adjustment' AND id > ?", [id, preMax]);
    expect(moves.c).toBe(1);
  });

  it('N. adjustment that would create negative stock fails and rolls back', () => {
    const { db, service, id, preMax } = setupItem(freshDb(), 1, { store: 10, counter: 2, current: 12 });

    expect(() => service.adjustStock({ inventoryItemId: id, field: 'counter', delta: -3 })).toThrow();

    const item = one(db, 'SELECT store_stock, counter_stock FROM inventory_items WHERE id=?', [id]);
    expect(item.store_stock).toBe(10);
    expect(item.counter_stock).toBe(2);

    const moves = one(db, "SELECT COUNT(*) as c FROM stock_movements WHERE inventory_item_id=? AND movement_type='adjustment' AND id > ?", [id, preMax]);
    expect(moves.c).toBe(0);
  });

  it('O. current_stock is never used as authoritative; logical stock is store+counter', () => {
    const { db, service, id } = setupItem(freshDb(), 1, { store: 10, counter: 5, current: 999 });

    expect(service.getLogicalStock(id)).toBe(15);

    expect(() => service.consumeFromCounter({ inventoryItemId: id, quantity: 6 })).toThrow();
  });

  it('P. legacy negative opening balance is not silently normalized', () => {
    const { db, service, id } = setupItem(freshDb(), 1, { store: 100, counter: -3, current: 97 });

    expect(() => service.consumeFromCounter({ inventoryItemId: id, quantity: 1 })).toThrow();

    const item = one(db, 'SELECT store_stock, counter_stock, current_stock FROM inventory_items WHERE id=?', [id]);
    expect(item.store_stock).toBe(100);
    expect(item.counter_stock).toBe(-3);
    expect(item.current_stock).toBe(97);
  });

  it('Q. movement failure rolls back stock mutation', () => {
    const { db, service, id, preMax } = setupItem(freshDb(), 1, { store: 100, counter: 10, current: 110 });
    service._insertMovement = () => { throw new Error('movement insert failure'); };

    expect(() => service.consumeFromCounter({ inventoryItemId: id, quantity: 3 })).toThrow();

    const item = one(db, 'SELECT store_stock, counter_stock FROM inventory_items WHERE id=?', [id]);
    expect(item.store_stock).toBe(100);
    expect(item.counter_stock).toBe(10);

    const moves = one(db, "SELECT COUNT(*) as c FROM stock_movements WHERE inventory_item_id=? AND movement_type='out' AND id > ?", [id, preMax]);
    expect(moves.c).toBe(0);
  });

  it('R. movement quantity exactly matches the stock delta', () => {
    const { db, service, id, preMax } = setupItem(freshDb(), 1, { store: 100, counter: 10, current: 110 });
    service.consumeFromCounter({ inventoryItemId: id, quantity: 3 });

    const movement = one(db, "SELECT quantity FROM stock_movements WHERE inventory_item_id=? AND movement_type='out' AND id > ? ORDER BY id DESC LIMIT 1", [id, preMax]);
    expect(movement.quantity).toBe(3);
  });

  it('S. multiple sequential operations produce correct final stock and ledger', () => {
    const { db, service, id, preMax } = setupItem(freshDb(), 1, { store: 50, counter: 10, current: 60 });

    service.issueToCounter({ inventoryItemId: id, quantity: 5 });
    service.consumeFromCounter({ inventoryItemId: id, quantity: 3 });
    service.returnToStore({ inventoryItemId: id, quantity: 2 });
    service.adjustStock({ inventoryItemId: id, field: 'store', delta: 1 });

    const item = one(db, 'SELECT store_stock, counter_stock FROM inventory_items WHERE id=?', [id]);
    expect(item.store_stock).toBe(48); // 50 - 5 + 2 + 1
    expect(item.counter_stock).toBe(10); // 10 + 5 - 3 - 2

    const moves = one(db, 'SELECT COUNT(*) as c FROM stock_movements WHERE id > ?', [preMax]);
    expect(moves.c).toBe(4);
  });

  it('persistence: stock and movement survive export/reload', () => {
    const { db, service, id, preMax } = setupItem(freshDb(), 1, { store: 100, counter: 10, current: 110 });
    service.consumeFromCounter({ inventoryItemId: id, quantity: 3 });

    const persisted = db.export();
    const db2 = new SQL.Database(persisted);
    const service2 = new StockService(db2);

    expect(service2.getLogicalStock(id)).toBe(107);

    const item = one(db2, 'SELECT counter_stock FROM inventory_items WHERE id=?', [id]);
    expect(item.counter_stock).toBe(7);

    const moves = one(db2, "SELECT COUNT(*) as c FROM stock_movements WHERE inventory_item_id=? AND movement_type='out' AND id > ?", [id, preMax]);
    expect(moves.c).toBe(1);
  });

  it('legacy V1 stock movements remain untouched', () => {
    const db = freshDb();
    const service = new StockService(db);
    const original = all(db, 'SELECT id, quantity, movement_type, reference_type FROM stock_movements WHERE inventory_item_id=1');

    service.addToStore({ inventoryItemId: 1, quantity: 2 });

    for (const o of original) {
      const after = one(db, 'SELECT quantity, movement_type, reference_type FROM stock_movements WHERE id=?', [o.id]);
      expect(after.quantity).toBe(o.quantity);
      expect(after.movement_type).toBe(o.movement_type);
      expect(after.reference_type).toBe(o.reference_type);
    }
  });
});
