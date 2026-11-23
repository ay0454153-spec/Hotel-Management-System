// tests/phase5.purchase.test.js
// Phase 5 — Atomic purchase + stock integration.
// Covers spec cases A–AK.

const fs = require('fs');
const path = require('path');
const { getSql, one, all } = require('./db-helpers');
const { MIGRATIONS } = require('../database/phase1_foundation_migrations');
const { MIGRATIONS: PHASE5_MIGRATIONS } = require('../database/phase5_purchase_migrations');

const { PurchaseService } = require('../services/commercial/PurchaseService');
const { StockService } = require('../services/stock/StockService');
const { ReversalService } = require('../services/commercial/ReversalService');
const { BillingTransactionService } = require('../services/commercial/BillingTransactionService');
const { CommercialDomainError } = require('../services/commercial/domain-errors');

let SQL;
let migratedData;

describe('Phase 5 Purchase + Stock Integration', () => {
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

  function lastId(db) {
    return db.exec('SELECT last_insert_rowid() as id')[0].values[0][0];
  }

  function setupInventory(db, { store = 0, counter = 0, current = null } = {}) {
    const cur = current === null ? store + counter : current;
    db.run(
      "INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, is_liquor) VALUES (?, 'General', ?, ?, ?, 'units', 0)",
      [`P5 Item ${Date.now()}-${Math.random()}`, cur, store, counter]
    );
    return lastId(db);
  }

  function setupDraftPurchase(db, items) {
    db.run("INSERT INTO purchases (supplier_id, status, created_by) VALUES (NULL, 'draft', 1)");
    const purchaseId = lastId(db);
    const itemIds = [];
    for (const it of items) {
      db.run(
        'INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount) VALUES (?, ?, ?, ?, ?, ?, 0, ?)',
        [purchaseId, it.inventory_item_id !== undefined ? it.inventory_item_id : null, it.item_name || 'Item', it.quantity, it.unit || 'units', it.rate || 10, it.total_amount || (it.quantity * (it.rate || 10))]
      );
      itemIds.push(lastId(db));
    }
    return { purchaseId, itemIds };
  }

  function getItem(db, id) {
    return one(db, 'SELECT id, store_stock, counter_stock, current_stock FROM inventory_items WHERE id = ?', [id]);
  }

  function purchaseMovements(db, purchaseId, type = null) {
    if (type) {
      return all(db, "SELECT * FROM stock_movements WHERE reference_type='purchase' AND reference_id=? AND movement_type=? ORDER BY id", [purchaseId, type]);
    }
    return all(db, "SELECT * FROM stock_movements WHERE reference_type='purchase' AND reference_id=? ORDER BY id", [purchaseId]);
  }

  // ---------- A–G: confirmation ----------

  describe('A. draft purchase confirmation succeeds', () => {
    it('confirms a draft purchase', () => {
      const db = freshDb();
      const invId = setupInventory(db, { store: 10, counter: 5 });
      const { purchaseId } = setupDraftPurchase(db, [{ inventory_item_id: invId, quantity: 10 }]);
      const svc = new PurchaseService(db);
      const r = svc.confirmPurchase(purchaseId);
      expect(r.status).toBe('confirmed');
      expect(one(db, 'SELECT status FROM purchases WHERE id=?', [purchaseId]).status).toBe('confirmed');
    });
  });

  describe('B/C/D. stock effects', () => {
    it('store_stock increases, counter_stock unchanged, logical stock correct', () => {
      const db = freshDb();
      const invId = setupInventory(db, { store: 100, counter: 20 });
      const { purchaseId } = setupDraftPurchase(db, [{ inventory_item_id: invId, quantity: 10 }]);
      new PurchaseService(db).confirmPurchase(purchaseId);
      const item = getItem(db, invId);
      expect(item.store_stock).toBe(110);
      expect(item.counter_stock).toBe(20);
      expect(item.store_stock + item.counter_stock).toBe(130);
    });
  });

  describe('E. current_stock re-synced', () => {
    it('current_stock is repaired to store+counter on mutation', () => {
      const db = freshDb();
      const invId = setupInventory(db, { store: 10, counter: 5, current: 999 });
      const { purchaseId } = setupDraftPurchase(db, [{ inventory_item_id: invId, quantity: 10 }]);
      new PurchaseService(db).confirmPurchase(purchaseId);
      const item = getItem(db, invId);
      expect(item.store_stock).toBe(20);
      expect(item.counter_stock).toBe(5);
      expect(item.current_stock).toBe(25); // synced: store + counter
    });
  });

  describe('F. exactly one IN movement per purchase item', () => {
    it('creates one IN movement linked to purchase + purchase_item', () => {
      const db = freshDb();
      const invId = setupInventory(db, { store: 0, counter: 0 });
      const { purchaseId, itemIds } = setupDraftPurchase(db, [{ inventory_item_id: invId, quantity: 7 }]);
      new PurchaseService(db).confirmPurchase(purchaseId);
      const movs = purchaseMovements(db, purchaseId, 'in');
      expect(movs.length).toBe(1);
      expect(movs[0].reference_id).toBe(purchaseId);
      expect(movs[0].purchase_item_id).toBe(itemIds[0]);
      expect(movs[0].quantity).toBe(7);
      expect(movs[0].inventory_item_id).toBe(invId);
      expect(Number(movs[0].is_reversal)).toBe(0);
    });
  });

  describe('G. multi-item purchase creates correct movements', () => {
    it('N items -> N IN movements, each linked to its purchase_item', () => {
      const db = freshDb();
      const inv1 = setupInventory(db, { store: 0, counter: 0 });
      const inv2 = setupInventory(db, { store: 0, counter: 0 });
      const inv3 = setupInventory(db, { store: 0, counter: 0 });
      const { purchaseId, itemIds } = setupDraftPurchase(db, [
        { inventory_item_id: inv1, quantity: 10 },
        { inventory_item_id: inv2, quantity: 5 },
        { inventory_item_id: inv3, quantity: 20 }
      ]);
      new PurchaseService(db).confirmPurchase(purchaseId);
      const movs = purchaseMovements(db, purchaseId, 'in');
      expect(movs.length).toBe(3);
      expect(movs.map(m => m.purchase_item_id).sort()).toEqual([...itemIds].sort());
      expect(getItem(db, inv1).store_stock).toBe(10);
      expect(getItem(db, inv2).store_stock).toBe(5);
      expect(getItem(db, inv3).store_stock).toBe(20);
    });
  });

  // ---------- H–I: state guards ----------

  describe('H. confirmed purchase cannot be confirmed twice', () => {
    it('second confirm throws, no second movement/stock', () => {
      const db = freshDb();
      const invId = setupInventory(db, { store: 0, counter: 0 });
      const { purchaseId } = setupDraftPurchase(db, [{ inventory_item_id: invId, quantity: 10 }]);
      const svc = new PurchaseService(db);
      svc.confirmPurchase(purchaseId);
      expect(() => svc.confirmPurchase(purchaseId)).toThrow();
      expect(purchaseMovements(db, purchaseId, 'in').length).toBe(1);
      expect(getItem(db, invId).store_stock).toBe(10);
      expect(one(db, 'SELECT status FROM purchases WHERE id=?', [purchaseId]).status).toBe('confirmed');
    });
  });

  describe('I. cancelled purchase cannot be confirmed', () => {
    it('confirm after cancel throws ALREADY_CANCELLED', () => {
      const db = freshDb();
      const invId = setupInventory(db, { store: 50, counter: 0 });
      const { purchaseId } = setupDraftPurchase(db, [{ inventory_item_id: invId, quantity: 10 }]);
      const svc = new PurchaseService(db);
      svc.confirmPurchase(purchaseId);
      svc.cancelConfirmedPurchase(purchaseId);
      try {
        svc.confirmPurchase(purchaseId);
        throw new Error('should have thrown');
      } catch (e) {
        expect(e.code).toBe('ALREADY_CANCELLED');
      }
    });
  });

  // ---------- J–N: validation + rollback ----------

  describe('J/K/L. invalid quantities rejected', () => {
    it('rejects NaN quantity', () => {
      const db = freshDb();
      const invId = setupInventory(db, { store: 0, counter: 0 });
      const { purchaseId } = setupDraftPurchase(db, [{ inventory_item_id: invId, quantity: 'abc' }]);
      expect(() => new PurchaseService(db).confirmPurchase(purchaseId)).toThrow();
      expect(one(db, 'SELECT status FROM purchases WHERE id=?', [purchaseId]).status).toBe('draft');
    });
    it('rejects zero quantity', () => {
      const db = freshDb();
      const invId = setupInventory(db, { store: 0, counter: 0 });
      const { purchaseId } = setupDraftPurchase(db, [{ inventory_item_id: invId, quantity: 0 }]);
      expect(() => new PurchaseService(db).confirmPurchase(purchaseId)).toThrow();
      expect(one(db, 'SELECT status FROM purchases WHERE id=?', [purchaseId]).status).toBe('draft');
    });
    it('rejects negative quantity', () => {
      const db = freshDb();
      const invId = setupInventory(db, { store: 0, counter: 0 });
      const { purchaseId } = setupDraftPurchase(db, [{ inventory_item_id: invId, quantity: -5 }]);
      expect(() => new PurchaseService(db).confirmPurchase(purchaseId)).toThrow();
      expect(one(db, 'SELECT status FROM purchases WHERE id=?', [purchaseId]).status).toBe('draft');
    });
  });

  describe('M. missing inventory item rejects entire purchase', () => {
    it('dangling inventory_item_id fails confirmation', () => {
      const db = freshDb();
      const { purchaseId } = setupDraftPurchase(db, [{ inventory_item_id: 999999, quantity: 5 }]);
      try {
        new PurchaseService(db).confirmPurchase(purchaseId);
        throw new Error('should have thrown');
      } catch (e) {
        expect(e.code).toBe('ENTITY_NOT_FOUND');
      }
      expect(one(db, 'SELECT status FROM purchases WHERE id=?', [purchaseId]).status).toBe('draft');
      expect(purchaseMovements(db, purchaseId).length).toBe(0);
    });
  });

  describe('N. one item failure rolls back all previous items', () => {
    it('item B dangling -> item A stock unchanged, no movements, purchase draft', () => {
      const db = freshDb();
      const invA = setupInventory(db, { store: 10, counter: 0 });
      const { purchaseId } = setupDraftPurchase(db, [
        { inventory_item_id: invA, quantity: 5 },
        { inventory_item_id: 999999, quantity: 5 }
      ]);
      expect(() => new PurchaseService(db).confirmPurchase(purchaseId)).toThrow();
      expect(getItem(db, invA).store_stock).toBe(10);
      expect(purchaseMovements(db, purchaseId).length).toBe(0);
      expect(one(db, 'SELECT status FROM purchases WHERE id=?', [purchaseId]).status).toBe('draft');
    });
  });

  describe('O. movement creation failure rolls back stock', () => {
    it('stock_movements missing -> stock update rolled back', () => {
      const db = freshDb();
      const invId = setupInventory(db, { store: 10, counter: 0 });
      const { purchaseId } = setupDraftPurchase(db, [{ inventory_item_id: invId, quantity: 5 }]);
      db.run('ALTER TABLE stock_movements RENAME TO stock_movements_tmp');
      try {
        expect(() => new PurchaseService(db).confirmPurchase(purchaseId)).toThrow();
      } finally {
        db.run('ALTER TABLE stock_movements_tmp RENAME TO stock_movements');
      }
      expect(getItem(db, invId).store_stock).toBe(10);
      expect(one(db, 'SELECT status FROM purchases WHERE id=?', [purchaseId]).status).toBe('draft');
      expect(purchaseMovements(db, purchaseId).length).toBe(0);
    });
  });

  describe('P. stock mutation failure rolls back movement', () => {
    it('addToStore throwing after mutation -> no movement survives', () => {
      const db = freshDb();
      const invId = setupInventory(db, { store: 10, counter: 0 });
      const { purchaseId } = setupDraftPurchase(db, [{ inventory_item_id: invId, quantity: 5 }]);
      const svc = new PurchaseService(db);
      const orig = svc.stockService.addToStore.bind(svc.stockService);
      svc.stockService.addToStore = (args) => { orig(args); throw new Error('injected post-mutation failure'); };
      const preMove = one(db, 'SELECT COALESCE(MAX(id),0) as m FROM stock_movements').m;
      expect(() => svc.confirmPurchase(purchaseId)).toThrow();
      expect(getItem(db, invId).store_stock).toBe(10);
      expect(one(db, 'SELECT COALESCE(MAX(id),0) as m FROM stock_movements').m).toBe(preMove);
      expect(one(db, 'SELECT status FROM purchases WHERE id=?', [purchaseId]).status).toBe('draft');
    });
  });

  // ---------- Q–AA: cancellation ----------

  describe('Q–V. successful cancellation reverses stock correctly', () => {
    it('full reversal: stock restored, original untouched, OUT reversal linked', () => {
      const db = freshDb();
      const invId = setupInventory(db, { store: 100, counter: 20 });
      const { purchaseId } = setupDraftPurchase(db, [{ inventory_item_id: invId, quantity: 10 }]);
      const svc = new PurchaseService(db);
      svc.confirmPurchase(purchaseId);
      expect(getItem(db, invId).store_stock).toBe(110);

      const orig = purchaseMovements(db, purchaseId, 'in')[0];
      svc.cancelConfirmedPurchase(purchaseId);

      const item = getItem(db, invId);
      expect(item.store_stock).toBe(100);   // Q
      expect(item.counter_stock).toBe(20);
      expect(item.store_stock + item.counter_stock).toBe(120);

      const origAfter = one(db, 'SELECT * FROM stock_movements WHERE id=?', [orig.id]);
      expect(origAfter.movement_type).toBe('in');          // R
      expect(origAfter.quantity).toBe(10);
      expect(Number(origAfter.is_reversal)).toBe(0);
      expect(origAfter.related_movement_id).toBeNull();

      const revs = all(db, 'SELECT * FROM stock_movements WHERE related_movement_id=? AND is_reversal=1', [orig.id]);
      expect(revs.length).toBe(1);
      expect(revs[0].movement_type).toBe('out');           // S
      expect(Number(revs[0].is_reversal)).toBe(1);         // T
      expect(revs[0].related_movement_id).toBe(orig.id);   // U
      expect(revs[0].reversal_group_id).toBeTruthy();      // V
      expect(revs[0].reference_type).toBe('purchase');
      expect(revs[0].reference_id).toBe(purchaseId);
      expect(revs[0].quantity).toBe(10);

      expect(one(db, 'SELECT status FROM purchases WHERE id=?', [purchaseId]).status).toBe('cancelled');
    });
  });

  describe('W. double cancellation rejected', () => {
    it('second cancel throws ALREADY_CANCELLED, no second reversal', () => {
      const db = freshDb();
      const invId = setupInventory(db, { store: 50, counter: 0 });
      const { purchaseId } = setupDraftPurchase(db, [{ inventory_item_id: invId, quantity: 10 }]);
      const svc = new PurchaseService(db);
      svc.confirmPurchase(purchaseId);
      svc.cancelConfirmedPurchase(purchaseId);
      try {
        svc.cancelConfirmedPurchase(purchaseId);
        throw new Error('should have thrown');
      } catch (e) {
        expect(e.code).toBe('ALREADY_CANCELLED');
      }
      const revs = all(db, "SELECT * FROM stock_movements WHERE reference_type='purchase' AND reference_id=? AND is_reversal=1", [purchaseId]);
      expect(revs.length).toBe(1);
      expect(getItem(db, invId).store_stock).toBe(50);
      expect(one(db, 'SELECT status FROM purchases WHERE id=?', [purchaseId]).status).toBe('cancelled');
    });
  });

  describe('X/Y/Z. cancellation cannot create negative stock', () => {
    it('cancel fails when store_stock < reversal qty; purchase stays confirmed, no reversal', () => {
      const db = freshDb();
      const invId = setupInventory(db, { store: 100, counter: 0 });
      const { purchaseId } = setupDraftPurchase(db, [{ inventory_item_id: invId, quantity: 10 }]);
      const svc = new PurchaseService(db);
      svc.confirmPurchase(purchaseId); // store = 110
      // Simulate consumption/issue reducing store to 5
      new StockService(db).consumeFromStore({ inventoryItemId: invId, quantity: 105, referenceType: 'adjustment', referenceId: null });
      expect(getItem(db, invId).store_stock).toBe(5);

      const preMove = one(db, 'SELECT COALESCE(MAX(id),0) as m FROM stock_movements').m;
      try {
        svc.cancelConfirmedPurchase(purchaseId);
        throw new Error('should have thrown');
      } catch (e) {
        expect(e.code).toBe('INSUFFICIENT_STOCK'); // X
      }
      expect(one(db, 'SELECT status FROM purchases WHERE id=?', [purchaseId]).status).toBe('confirmed'); // Y
      expect(getItem(db, invId).store_stock).toBe(5);
      const newMovs = all(db, 'SELECT * FROM stock_movements WHERE id > ?', [preMove]);
      expect(newMovs.filter(m => Number(m.is_reversal) === 1).length).toBe(0); // Z
      const orig = purchaseMovements(db, purchaseId, 'in')[0];
      expect(Number(orig.is_reversal)).toBe(0);
    });
  });

  describe('AA. multi-item cancellation is atomic', () => {
    it('if item B cannot reverse, A and C are not reversed either', () => {
      const db = freshDb();
      const invA = setupInventory(db, { store: 0, counter: 0 });
      const invB = setupInventory(db, { store: 0, counter: 0 });
      const invC = setupInventory(db, { store: 0, counter: 0 });
      const { purchaseId } = setupDraftPurchase(db, [
        { inventory_item_id: invA, quantity: 10 },
        { inventory_item_id: invB, quantity: 5 },
        { inventory_item_id: invC, quantity: 20 }
      ]);
      const svc = new PurchaseService(db);
      svc.confirmPurchase(purchaseId);
      // Drain B's store below its purchase qty
      new StockService(db).consumeFromStore({ inventoryItemId: invB, quantity: 4, referenceType: 'adjustment' });
      expect(getItem(db, invB).store_stock).toBe(1);

      expect(() => svc.cancelConfirmedPurchase(purchaseId)).toThrow();
      expect(getItem(db, invA).store_stock).toBe(10);
      expect(getItem(db, invB).store_stock).toBe(1);
      expect(getItem(db, invC).store_stock).toBe(20);
      expect(one(db, 'SELECT status FROM purchases WHERE id=?', [purchaseId]).status).toBe('confirmed');
      const revs = all(db, "SELECT * FROM stock_movements WHERE reference_type='purchase' AND reference_id=? AND is_reversal=1", [purchaseId]);
      expect(revs.length).toBe(0);
    });
  });

  // ---------- AB–AC: delete safety ----------

  describe('AB. confirmed purchase cannot be hard-deleted', () => {
    it('deletePurchase throws CANNOT_DELETE_NON_DRAFT', () => {
      const db = freshDb();
      const invId = setupInventory(db, { store: 0, counter: 0 });
      const { purchaseId } = setupDraftPurchase(db, [{ inventory_item_id: invId, quantity: 5 }]);
      const svc = new PurchaseService(db);
      svc.confirmPurchase(purchaseId);
      try {
        svc.deletePurchase(purchaseId);
        throw new Error('should have thrown');
      } catch (e) {
        expect(e.code).toBe('CANNOT_DELETE_NON_DRAFT');
      }
      expect(one(db, 'SELECT id FROM purchases WHERE id=?', [purchaseId]).id).toBe(purchaseId);
    });
  });

  describe('AC. cancelled purchase history preserved', () => {
    it('cancelled purchase cannot be deleted; rows + movements intact', () => {
      const db = freshDb();
      const invId = setupInventory(db, { store: 50, counter: 0 });
      const { purchaseId } = setupDraftPurchase(db, [{ inventory_item_id: invId, quantity: 5 }]);
      const svc = new PurchaseService(db);
      svc.confirmPurchase(purchaseId);
      svc.cancelConfirmedPurchase(purchaseId);
      try {
        svc.deletePurchase(purchaseId);
        throw new Error('should have thrown');
      } catch (e) {
        expect(e.code).toBe('CANNOT_DELETE_NON_DRAFT');
      }
      expect(one(db, 'SELECT status FROM purchases WHERE id=?', [purchaseId]).status).toBe('cancelled');
      expect(all(db, 'SELECT * FROM purchase_items WHERE purchase_id=?', [purchaseId]).length).toBe(1);
      expect(purchaseMovements(db, purchaseId).length).toBe(2); // original IN + reversal OUT
    });
  });

  describe('draft purchase can still be deleted', () => {
    it('deletePurchase removes draft purchase + items', () => {
      const db = freshDb();
      const invId = setupInventory(db, { store: 0, counter: 0 });
      const { purchaseId } = setupDraftPurchase(db, [{ inventory_item_id: invId, quantity: 5 }]);
      const r = new PurchaseService(db).deletePurchase(purchaseId);
      expect(r.deleted).toBe(true);
      expect(one(db, 'SELECT COUNT(*) as c FROM purchases WHERE id=?', [purchaseId]).c).toBe(0);
      expect(one(db, 'SELECT COUNT(*) as c FROM purchase_items WHERE purchase_id=?', [purchaseId]).c).toBe(0);
    });
  });

  // ---------- AD–AF: legacy preservation ----------

  describe('AD. legacy purchase remains unchanged', () => {
    it('existing confirmed purchase row + movements untouched by new purchase ops', () => {
      const db = freshDb();
      // Find a legacy confirmed purchase, or simulate one V1-style
      let legacy = one(db, "SELECT * FROM purchases WHERE status='confirmed' ORDER BY id LIMIT 1");
      if (!legacy) {
        db.run("INSERT INTO purchases (supplier_id, status, created_by) VALUES (NULL, 'confirmed', 1)");
        const pid = lastId(db);
        db.run('INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount) VALUES (?, NULL, ?, 5, ?, 10, 0, 50)', [pid, 'Legacy Item', 'units']);
        legacy = one(db, 'SELECT * FROM purchases WHERE id=?', [pid]);
      }
      const legacyMovs = all(db, "SELECT * FROM stock_movements WHERE reference_type='purchase' AND reference_id=?", [legacy.id]);

      // Run new purchase ops
      const invId = setupInventory(db, { store: 10, counter: 0 });
      const { purchaseId } = setupDraftPurchase(db, [{ inventory_item_id: invId, quantity: 5 }]);
      const svc = new PurchaseService(db);
      svc.confirmPurchase(purchaseId);
      svc.cancelConfirmedPurchase(purchaseId);

      const legacyAfter = one(db, 'SELECT * FROM purchases WHERE id=?', [legacy.id]);
      expect(legacyAfter.status).toBe(legacy.status);
      expect(legacyAfter.total_amount).toBe(legacy.total_amount);
      const legacyMovsAfter = all(db, "SELECT * FROM stock_movements WHERE reference_type='purchase' AND reference_id=?", [legacy.id]);
      expect(legacyMovsAfter.length).toBe(legacyMovs.length);
    });
  });

  describe('AE/AF. legacy anomalies not normalized by purchase code', () => {
    it('current_stock mismatch + negative counter_stock preserved', () => {
      const db = freshDb();
      const mismatchId = setupInventory(db, { store: 10, counter: 5, current: 999 });
      const negId = setupInventory(db, { store: 10, counter: 0 });
      db.run('UPDATE inventory_items SET counter_stock=-3 WHERE id=?', [negId]);

      const invId = setupInventory(db, { store: 10, counter: 0 });
      const { purchaseId } = setupDraftPurchase(db, [{ inventory_item_id: invId, quantity: 5 }]);
      const svc = new PurchaseService(db);
      svc.confirmPurchase(purchaseId);
      svc.cancelConfirmedPurchase(purchaseId);

      expect(getItem(db, mismatchId).current_stock).toBe(999);
      expect(getItem(db, negId).counter_stock).toBe(-3);
    });
  });

  // ---------- AG: persistence ----------

  describe('AG. persistence after export/reload', () => {
    it('confirm + cancel state survives export/reload', () => {
      const db = freshDb();
      const invId = setupInventory(db, { store: 100, counter: 20 });
      const { purchaseId } = setupDraftPurchase(db, [{ inventory_item_id: invId, quantity: 10 }]);
      const svc = new PurchaseService(db);
      svc.confirmPurchase(purchaseId);

      // Reload after confirm
      let db2 = new SQL.Database(db.export());
      expect(one(db2, 'SELECT status FROM purchases WHERE id=?', [purchaseId]).status).toBe('confirmed');
      expect(getItem(db2, invId).store_stock).toBe(110);
      expect(purchaseMovements(db2, purchaseId, 'in').length).toBe(1);
      db2.close();

      // Cancel, reload again
      svc.cancelConfirmedPurchase(purchaseId);
      db2 = new SQL.Database(db.export());
      expect(one(db2, 'SELECT status FROM purchases WHERE id=?', [purchaseId]).status).toBe('cancelled');
      expect(getItem(db2, invId).store_stock).toBe(100);
      const orig = purchaseMovements(db2, purchaseId, 'in')[0];
      expect(Number(orig.is_reversal)).toBe(0);
      const revs = all(db2, 'SELECT * FROM stock_movements WHERE related_movement_id=? AND is_reversal=1', [orig.id]);
      expect(revs.length).toBe(1);
      db2.close();
    });
  });

  // ---------- AH–AK: phase regressions ----------

  describe('AH. Phase 1 regression', () => {
    it('V2 foundation tables exist, historical counts intact', () => {
      const db = freshDb();
      const tables = all(db, "SELECT name FROM sqlite_master WHERE type='table'").map(t => t.name);
      expect(tables).toContain('bill_items');
      expect(tables).toContain('payments');
      expect(tables).toContain('bill_sequences');
      expect(tables).toContain('legacy_anomalies');
      expect(one(db, 'SELECT COUNT(*) as c FROM bills').c).toBeGreaterThan(0);
    });
  });

  describe('AI. Phase 2 regression', () => {
    it('StockService.consumeFromCounter still works', () => {
      const db = freshDb();
      const invId = setupInventory(db, { store: 10, counter: 5 });
      const r = new StockService(db).consumeFromCounter({ inventoryItemId: invId, quantity: 2, referenceType: 'bill', referenceId: 1 });
      expect(r.counterStock).toBe(3);
      const m = one(db, 'SELECT * FROM stock_movements WHERE id=?', [r.movementId]);
      expect(m.movement_type).toBe('out');
    });
  });

  describe('AJ. Phase 3 regression', () => {
    it('ReversalService reverses a generic out movement', () => {
      const db = freshDb();
      const invId = setupInventory(db, { store: 10, counter: 5 });
      const stock = new StockService(db);
      const c = stock.consumeFromCounter({ inventoryItemId: invId, quantity: 1, referenceType: 'bill', referenceId: 1 });
      const rev = new ReversalService(db).reverseMovement(c.movementId);
      const rm = one(db, 'SELECT * FROM stock_movements WHERE id=?', [rev.newMovementId]);
      expect(rm.movement_type).toBe('in');
      expect(Number(rm.is_reversal)).toBe(1);
      expect(rm.related_movement_id).toBe(c.movementId);
    });
  });

  describe('AK. Phase 4 regression', () => {
    it('billing still produces bill-linked OUT movements; purchase IN does not interfere', () => {
      const db = freshDb();
      const invId = setupInventory(db, { store: 50, counter: 10 });
      // Purchase adds to store only — counter unchanged
      const { purchaseId } = setupDraftPurchase(db, [{ inventory_item_id: invId, quantity: 20 }]);
      new PurchaseService(db).confirmPurchase(purchaseId);
      expect(getItem(db, invId).store_stock).toBe(70);
      expect(getItem(db, invId).counter_stock).toBe(10);

      // Billing consumes from counter only
      db.run("INSERT OR IGNORE INTO users (id, name, email, password_hash, role) VALUES (1, 'Admin', 'a@t.com', 'h', 'owner')");
      db.run("INSERT OR REPLACE INTO tables (id, table_number, floor_name, status) VALUES (900, 'T900', 'G', 'available')");
      db.run("INSERT OR REPLACE INTO menu_items (id, name, price, category_id, inventory_item_id, is_available) VALUES (900, 'P5 Food', 100, 1, ?, 1)", [invId]);
      db.run("INSERT OR REPLACE INTO bill_sequences (prefix, next_number) VALUES ('B-', 1)");
      const billingTx = new BillingTransactionService(db);
      const res = billingTx.generateBill({
        tableId: 900, userId: 1,
        items: [{ menu_item_id: 900, name: 'P5 Food', quantity: 2, unit_price: 100, is_liquor: false, inventory_item_id: invId, peg_size_ml: null }],
        totals: { subtotal: 200, food_subtotal: 200, liquor_subtotal: 0, gst_percent: 5, gst_amount: 10, food_gst_percent: 5, food_gst_amount: 10, liquor_excise_percent: 0, liquor_excise_amount: 0, discount_type: 'none', discount_value: 0, discount_amount: 0, grand_total: 210 },
        paymentMethod: 'cash', createdBy: 1, idempotencyKey: 'p5-bill-1'
      });
      const billMovs = all(db, "SELECT * FROM stock_movements WHERE reference_type='bill' AND reference_id=?", [res.billId]);
      expect(billMovs.length).toBe(1);
      expect(billMovs[0].movement_type).toBe('out');
      // Food items deduct store_stock — kitchen stock lives in store.
      expect(getItem(db, invId).counter_stock).toBe(10);  // counter untouched
      expect(getItem(db, invId).store_stock).toBe(68);    // 70 - 2
    });
  });
});
