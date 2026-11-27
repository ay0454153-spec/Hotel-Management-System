// services/commercial/BillingTransactionService.js
// Future Phase 4 atomic billing transaction contract.
// NOT wired into billing:generateBill in Phase 3.

const crypto = require('crypto');
const { BaseService } = require('./BaseService');
const { OrderService } = require('./OrderService');
const { BillService } = require('./BillService');
const { BillItemSnapshotService } = require('./BillItemSnapshotService');
const { StockConsumptionService } = require('./StockConsumptionService');
const { ReversalService } = require('./ReversalService');
const { StockService } = require('../stock/StockService');
const { invalidateStockPools } = require('../excise/ExciseReportService');
const { PaymentService } = require('./PaymentService');
const { IdempotencyService } = require('./IdempotencyService');
const { resolvePegSource } = require('../stock/pegResolve');
const { TaxService } = require('./TaxService');
const { resolveLiveTableLabel } = require('../../electron/utils/tableLabel');
const { rateFlags } = require('../../electron/utils/rateFlags');
const {
  CommercialDomainError,
  invalidStateTransition,
  invalidQuantity,
  entityNotFound,
  alreadyCancelled,
  alreadyReversed
} = require('./domain-errors');

class BillingTransactionService extends BaseService {
  constructor(db) {
    super(db);
    this.orderService = new OrderService(db);
    this.billService = new BillService(db);
    this.snapshotService = new BillItemSnapshotService(db);
    this.stockService = new StockService(db);
    this.consumptionService = new StockConsumptionService(db);
    this.reversalService = new ReversalService(db);
    this.paymentService = new PaymentService(db);
    this.idempotency = new IdempotencyService(db);
    this.taxService = new TaxService(db);
  }

  _setting(key, dflt) {
    const row = this._one('SELECT value FROM settings WHERE key = ?', [key]);
    const v = row?.value;
    return v !== undefined && v !== null && v !== '' ? Number(v) : dflt;
  }

  // Resolve each bill item's category_id + is_liquor from the DB so the
  // server-side tax computation never trusts frontend-supplied flags.
  // is_liquor is true when either the menu item or its linked inventory
  // item is flagged liquor.
  _enrichBillItems(items) {
    // menu_items.is_liquor is added by a later migration and may be absent
    // in older/minimal schemas; resolve it only when the column exists.
    const miHasLiquor = this._hasColumn('menu_items', 'is_liquor');
    const invHasLiquor = this._hasColumn('inventory_items', 'is_liquor');
    const miCols = `id, category_id, inventory_item_id${miHasLiquor ? ', is_liquor' : ''}`;
    const invCols = `id${invHasLiquor ? ', is_liquor' : ''}`;
    return items.map(item => {
      const mi = item.menu_item_id
        ? this._one(`SELECT ${miCols} FROM menu_items WHERE id = ?`, [item.menu_item_id])
        : null;
      const invId = item.inventory_item_id || mi?.inventory_item_id || null;
      const inv = invId
        ? this._one(`SELECT ${invCols} FROM inventory_items WHERE id = ?`, [invId])
        : null;
      const isLiquor = !!(mi?.is_liquor) || !!(inv?.is_liquor) || !!item.is_liquor;
      return {
        ...item,
        category_id: mi?.category_id || null,
        is_liquor: isLiquor,
      };
    });
  }

  _getBillPrefix() {
    const row = this._one("SELECT value FROM settings WHERE key='bill_prefix'");
    return row?.value || 'BILL';
  }

  // Parallel series for the alt ledger — own bill_sequences row, so the
  // main series never shows gaps.
  _getAltPrefix() {
    const row = this._one("SELECT value FROM settings WHERE key='ledger_alt_prefix'");
    return row?.value || 'C';
  }

  // Merged member tables mirror the host. When the host frees, the group
  // dissolves so members free with it. No-op when merged_into is absent.
  _syncMergedMembers(hostTableId, hostStatus) {
    try {
      if (hostStatus === 'available') {
        this._exec("UPDATE tables SET merged_into = NULL, status = 'available' WHERE merged_into = ?", [hostTableId]);
      } else {
        this._exec('UPDATE tables SET status = ? WHERE merged_into = ?', [hostStatus, hostTableId]);
      }
    } catch (e) {
      // Pre-v40 schema — nothing to sync.
    }
  }

  _findOrCreateOrder({ orderId, tableId, userId }) {
    if (orderId) {
      // Table-less quick orders (takeaway/delivery) have table_id NULL —
      // match by id only in that case since NULL never equals a bound value.
      const existing = tableId
        ? this._one(
            'SELECT id, status FROM orders WHERE id = ? AND table_id = ? LIMIT 1',
            [orderId, tableId]
          )
        : this._one(
            'SELECT id, status FROM orders WHERE id = ? AND table_id IS NULL LIMIT 1',
            [orderId]
          );
      if (existing?.id) {
        if (existing.status === 'billed') {
          throw new CommercialDomainError('ORDER_ALREADY_BILLED', 'Bill already generated for this order');
        }
        if (!['open', 'held'].includes(existing.status)) {
          throw invalidStateTransition(existing.status, 'billed');
        }
        return existing.id;
      }
    }

    if (tableId) {
      // Same-day only — an open/held order left over from yesterday must stay
      // visible instead of silently absorbing today's bill (and its items).
      const openOrder = this._one(
        `SELECT id FROM orders WHERE table_id = ? AND status IN ('open','held')
         AND date(created_at) = date('now','localtime')
         ORDER BY created_at DESC LIMIT 1`,
        [tableId]
      );
      if (openOrder?.id) return openOrder.id;
    }

    this._exec(
      `INSERT INTO orders (table_id, user_id, status, created_at, updated_at)
       VALUES (?, ?, 'open', datetime('now','localtime'), datetime('now','localtime'))`,
      [tableId, userId || null]
    );
    return this._lastId();
  }

  _replaceOrderItems(orderId, items) {
    const oiFlags = this._hasColumn('order_items', 'price_overridden');
    // Snapshot existing flags before the rebuild — the flag is operator truth
    // (a hand-priced line), not a live-menu comparison. Without this, a menu
    // price edit between order and bill retroactively flags every line still
    // charging the old rate when rateFlags re-derives vs the live menu price.
    const kept = new Map();
    if (oiFlags) {
      for (const r of this._all('SELECT menu_item_id, unit_price, original_price, price_overridden FROM order_items WHERE order_id = ?', [orderId])) {
        kept.set(`${r.menu_item_id}|${Number(r.unit_price)}`, r);
      }
    }
    // order_items ids are unstable — this rebuild DELETEs every row and
    // re-inserts, so any stock_movements.order_item_id pointing at the old
    // rows would dangle (the Sarovar audit found 177 orphans this way).
    // Capture the old rows; after the reinsert each movement is remapped
    // onto the surviving line with the same item+price, or NULLed when the
    // line left the order.
    const oldRows = this._all(
      'SELECT id, menu_item_id, unit_price FROM order_items WHERE order_id = ? ORDER BY id',
      [orderId]
    );
    this._exec('DELETE FROM order_items WHERE order_id = ?', [orderId]);
    const orderItemIds = [];
    for (const item of items) {
      const binds = [orderId, item.menu_item_id || null, item.name, item.quantity, item.unit_price];
      if (oiFlags) {
        // Same item still charging the same rate → keep its flag; a new line
        // or a line whose price changed re-derives vs the live menu/tier list.
        const prev = kept.get(`${item.menu_item_id || null}|${Number(item.unit_price)}`);
        const rf = prev
          ? { original: prev.original_price, flag: prev.price_overridden }
          : rateFlags(this.db, item);
        binds.push(rf.original, rf.flag);
      }
      this._exec(
        `INSERT INTO order_items (order_id, menu_item_id, item_name, quantity, unit_price${oiFlags ? ', original_price, price_overridden' : ''})
         VALUES (?, ?, ?, ?, ?${oiFlags ? ', ?, ?' : ''})`,
        binds
      );
      orderItemIds.push(this._lastId());
    }
    this._remapOrderItemRefs(orderId, oldRows);
    return orderItemIds;
  }

  // Remap stock_movements.order_item_id after an order_items rebuild.
  // Old rows match new rows FIFO per (menu_item_id, unit_price) — the same
  // key the resync uses to keep bill_items stable. Unmatched old rows mean
  // the line left the order: the movement link is NULLed rather than left
  // dangling at a dead id (which rowid reuse could misattach later).
  _remapOrderItemRefs(orderId, oldRows) {
    if (!this._hasColumn('stock_movements', 'order_item_id') || !oldRows.length) return;
    const newRows = this._all(
      'SELECT id, menu_item_id, unit_price FROM order_items WHERE order_id = ? ORDER BY id',
      [orderId]
    );
    const pool = new Map();
    for (const n of newRows) {
      const k = `${n.menu_item_id}|${Number(n.unit_price)}`;
      if (!pool.has(k)) pool.set(k, []);
      pool.get(k).push(n.id);
    }
    for (const o of oldRows) {
      const q = pool.get(`${o.menu_item_id}|${Number(o.unit_price)}`);
      const newId = q && q.length ? q.shift() : null;
      if (newId) {
        this._exec('UPDATE stock_movements SET order_item_id = ? WHERE order_item_id = ?', [newId, o.id]);
      } else {
        this._exec('UPDATE stock_movements SET order_item_id = NULL WHERE order_item_id = ?', [o.id]);
      }
    }
  }

  _getInventoryItem(inventoryItemId) {
    if (!inventoryItemId) return null;
    // is_parent_brand lands at schema v50 — absent on older/minimal schemas,
    // so resolve it only when the column exists (same guard as is_liquor).
    const hasParent = this._hasColumn('inventory_items', 'is_parent_brand');
    const inv = this._one(
      `SELECT id, is_liquor, bottle_size_ml${hasParent ? ', is_parent_brand' : ''} FROM inventory_items WHERE id = ?`,
      [inventoryItemId]
    );
    if (!inv) throw entityNotFound('InventoryItem', inventoryItemId);
    return inv;
  }

  // Sub-brand resolution — a "parent brand" row (is_parent_brand=1) is a
  // display-only shell. A peg sale linked to it must draw from one of its
  // sub-brand SKUs: the first child (pour_priority, then id) whose
  // counter_stock covers the needed quantity. Never splits, NEVER goes
  // negative — when no child covers, the line consumes nothing (returns
  // null) and the bill still completes, exactly like an unlinked menu item.
  // The returned id is what lands on bill_items.inventory_item_id, so
  // excise/stock/reversal always see the real SKU — never the shell.
  _resolvePegSource(inv, quantity, pegSizeMl, bottleSizeMl) {
    return resolvePegSource(this.db, inv, quantity, pegSizeMl, bottleSizeMl);
  }

  generateBill({
    orderId = null,
    tableId,
    userId = null,
    items = [],
    totals = {},
    paymentMethod = 'cash',
    khataCustomerName = null,
    createdBy = null,
    idempotencyKey = null
  }) {
    // Quick orders (takeaway/delivery) are table-less: orderId is required
    // in that case since there is no table to anchor an order to.
    if (!tableId && !orderId) {
      throw new CommercialDomainError('MISSING_TABLE', 'tableId or orderId is required');
    }
    if (!items || items.length === 0) throw new CommercialDomainError('MISSING_ITEMS', 'items are required');

    const key = idempotencyKey || `bill-${tableId || orderId}-${Date.now()}-${crypto.randomUUID()}`;

    return this._inTransaction(() => {
      this.idempotency.ensureTable();
      this.idempotency.assertUnique(key, 'bill');

      // Alt ledger — table-driven: bills on ledger=1 tables go to the
      // segregated register (own bill series, hidden reads, exempt-pool
      // stock attribution). Guarded for pre-48 schemas.
      let tableLedger = 0;
      if (tableId) {
        const table = this._one('SELECT id FROM tables WHERE id = ?', [tableId]);
        if (!table) throw entityNotFound('Table', tableId);
        try {
          if (this._hasColumn('tables', 'ledger')) {
            tableLedger = Number(this._one('SELECT ledger FROM tables WHERE id = ?', [tableId])?.ledger) || 0;
          }
        } catch (_) { /* ledger column absent */ }
      }

      const finalOrderId = this._findOrCreateOrder({ orderId, tableId, userId });
      if (tableLedger === 1) {
        try { this._exec('UPDATE orders SET ledger = 1 WHERE id = ?', [finalOrderId]); } catch (_) {}
      }
      const orderItemIds = this._replaceOrderItems(finalOrderId, items);

      const order = this.orderService.getOrder(finalOrderId);
      if (!['open', 'kot_sent', 'bar_sent'].includes(order.status)) {
        throw invalidStateTransition(order.status, 'billed');
      }

      // ---- Server-side totals (single source of truth) ----
      // Never trust the frontend-computed grand_total/tax split. Resolve
      // category + liquor flag from the DB and run the same TaxService.compute
      // used by the tax:compute IPC so POS display, stored bill and receipt
      // all agree. Liquor is charged the configured liquor rate — it is NOT
      // treated as food GST.
      const enriched = this._enrichBillItems(items);
      // Alt tables are liquor-only — the menu filter is the first line;
      // this is the authoritative one.
      if (tableLedger === 1 && enriched.some(i => !i.is_liquor)) {
        throw new CommercialDomainError('ALT_LIQUOR_ONLY', 'This table serves liquor items only');
      }
      const lineSum = (list) => list.reduce((s, i) => s + (Number(i.unit_price) || 0) * (Number(i.quantity) || 0), 0);
      const subtotal = lineSum(enriched);
      const foodSubtotal = lineSum(enriched.filter(i => !i.is_liquor));
      const liquorSubtotal = lineSum(enriched.filter(i => i.is_liquor));
      const discountAmount = Number(totals.discount_amount) || 0;
      const foodPct = this._setting('food_gst_percent', 5);
      const liquorPct = this._setting('liquor_gst_percent', 28);
      const tax = this.taxService.compute(
        enriched.map(i => ({
          quantity: i.quantity,
          unit_price: i.unit_price,
          category_id: i.category_id,
          is_liquor: i.is_liquor,
        })),
        { discountAmount, foodPct, liquorPct }
      );
      // grand_total = (subtotal − discount) + food_tax + liquor_charge.
      // gst_amount holds only the food GST (liquor is not GST); the liquor
      // charge is stored separately in liquor_excise_amount.
      const grandTotal = (subtotal - discountAmount) + tax.total;

      const billNumber = this.billService.allocateNextBillNumber(
        tableLedger === 1 ? this._getAltPrefix() : this._getBillPrefix()
      );
      const bill = this.billService.createBill({
        orderId: finalOrderId,
        billNumber,
        subtotal,
        foodSubtotal,
        liquorSubtotal,
        gstPercent: foodPct,
        gstAmount: tax.food,
        foodGstPercent: foodPct,
        foodGstAmount: tax.food,
        liquorExcisePercent: liquorPct,
        liquorExciseAmount: tax.liquor,
        discountType: totals.discount_type || 'none',
        discountValue: totals.discount_value || 0,
        discountAmount,
        grandTotal,
        paymentMethod,
        khataCustomerName,
        khataStatus: paymentMethod === 'khata' ? 'pending' : null,
        createdBy
      });

      if (tableLedger === 1) {
        try { this._exec('UPDATE bills SET ledger = 1 WHERE id = ?', [bill.billId]); } catch (_) {}
      }

      // Merged-table group: snapshot "G5 + G6" so history keeps it after the
      // group dissolves on payment. Single tables leave table_label NULL.
      try {
        if (tableId) {
          const hasMembers = this._one('SELECT 1 AS x FROM tables WHERE merged_into = ? LIMIT 1', [tableId]);
          if (hasMembers) {
            const label = resolveLiveTableLabel(this.db, tableId);
            if (label) this._exec('UPDATE bills SET table_label = ? WHERE id = ?', [label, bill.billId]);
          }
        }
      } catch (e) {
        // Pre-v41 schema — label column absent; bill still valid.
      }

      // Record the dominant tax profile used (null when only flat rates applied).
      try {
        if (tax.profileId != null) {
          this._exec('UPDATE bills SET tax_profile_id = ? WHERE id = ?', [tax.profileId, bill.billId]);
        }
      } catch { /* tax_profile_id column absent on older schemas */ }

      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
          throw invalidQuantity(item.quantity);
        }
        const inv = this._getInventoryItem(item.inventory_item_id);
        // Shell link → resolve to the sub-brand SKU that will actually pour.
        // null = shell with no covering child — snapshot stays unlinked
        // (never the shell id) and nothing is consumed.
        const resolvedInvId = this._resolvePegSource(inv, item.quantity, item.peg_size_ml, item.bottle_size_ml);
        const billItemId = this.snapshotService.createSnapshot({
          billId: bill.billId,
          orderItemId: orderItemIds[i],
          menuItemId: item.menu_item_id,
          inventoryItemId: resolvedInvId,
          itemNameSnapshot: item.name,
          quantity: item.quantity,
          unitPrice: item.unit_price,
          discount: 0,
          tax: 0,
          lineTotal: item.quantity * item.unit_price,
          pegSizeMl: item.peg_size_ml,
          bottleSizeMl: item.bottle_size_ml || inv?.bottle_size_ml || null
        });

        if (resolvedInvId || this.consumptionService.hasRecipeForMenuItem(item.menu_item_id)) {
          // Pour-claim first — stock sent to bar/kitchen already deducted
          // at send time; only the shortfall consumes fresh here.
          const claim = resolvedInvId
            ? this.consumptionService.claimOrderPoursForBillItem(billItemId, finalOrderId)
            : { claimed: 0 };
          if (!claim.claimed) this.consumptionService.consumeForBillItem(billItemId);
        }
      }

      this.orderService.transition(finalOrderId, 'billed');
      if (tableId) {
        this._exec('UPDATE tables SET status = ? WHERE id = ?', ['billing', tableId]);
        this._syncMergedMembers(tableId, 'billing');
      }

      return {
        billId: bill.billId,
        billNumber,
        orderId: finalOrderId,
        itemCount: items.length,
        grandTotal
      };
    });
  }

  createBillFromOrder({ orderId, billItems = [], idempotencyKey }) {
    return this._inTransaction(() => {
      if (!idempotencyKey) {
        throw new CommercialDomainError('IDEMPOTENCY_KEY_REQUIRED', 'idempotencyKey is required');
      }
      this.idempotency.ensureTable();
      if (this.idempotency.hasKey(idempotencyKey)) {
        throw new CommercialDomainError('DUPLICATE_REQUEST', `Duplicate idempotency key: ${idempotencyKey}`);
      }
      this.idempotency.recordKey(idempotencyKey, 'bill');

      const order = this.orderService.getOrder(orderId);
      const billable = ['open', 'kot_sent', 'bar_sent'];
      if (!billable.includes(order.status)) {
        throw invalidStateTransition(order.status, 'billed');
      }

      let orderLedger = 0;
      try { orderLedger = Number(order.ledger) || 0; } catch (_) {}
      const billNumber = this.billService.allocateNextBillNumber(
        orderLedger === 1 ? this._getAltPrefix() : this._getBillPrefix()
      );
      const grandTotal = billItems.reduce((sum, i) => sum + (Number(i.lineTotal) || 0), 0);

      const bill = this.billService.createBill({
        orderId,
        billNumber,
        grandTotal
      });
      if (orderLedger === 1) {
        try { this._exec('UPDATE bills SET ledger = 1 WHERE id = ?', [bill.billId]); } catch (_) {}
      }

      for (const item of billItems) {
        if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
          throw invalidQuantity(item.quantity);
        }

        const inv = this._getInventoryItem(item.inventoryItemId);
        const resolvedInvId = this._resolvePegSource(inv, item.quantity, item.pegSizeMl, item.bottleSizeMl);
        const billItemId = this.snapshotService.createSnapshot({
          billId: bill.billId,
          orderItemId: item.orderItemId,
          menuItemId: item.menuItemId,
          inventoryItemId: resolvedInvId,
          itemNameSnapshot: item.itemNameSnapshot,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          discount: item.discount,
          tax: item.tax,
          lineTotal: item.lineTotal,
          pegSizeMl: item.pegSizeMl,
          bottleSizeMl: item.bottleSizeMl
        });

        if (resolvedInvId || this.consumptionService.hasRecipeForMenuItem(item.menuItemId)) {
          const claim = resolvedInvId
            ? this.consumptionService.claimOrderPoursForBillItem(billItemId, orderId)
            : { claimed: 0 };
          if (!claim.claimed) this.consumptionService.consumeForBillItem(billItemId);
        }
      }

      this.orderService.transition(orderId, 'billed');

      return {
        billId: bill.billId,
        billNumber,
        orderId,
        itemCount: billItems.length,
        grandTotal
      };
    });
  }

  // Phase 7 — atomic bill cancellation + stock reversal.
  // Reverses every bill-linked OUT movement (restoring counter stock via
  // ReversalService -> StockService.addToCounter), cancels the order, and
  // releases the table — all inside one transaction. Any failure rolls back.
  cancelBill(billId, opts = {}) {
    return this._inTransaction(() => {
      const bill = this._one(
        `SELECT id, order_id${this._hasColumn('bills', 'is_voided') ? ', is_voided' : ''} FROM bills WHERE id = ?`,
        [billId]
      );
      if (!bill) throw entityNotFound('Bill', billId);
      // Re-void must never re-run: order-linked bills would stop at
      // alreadyCancelled below, but order_id-less bills would re-insert the
      // synthetic 'refunded' payment rows — corrupting the payments ledger.
      if (Number(bill.is_voided)) {
        throw new CommercialDomainError('BILL_ALREADY_VOIDED', `Bill ${billId} is already voided`);
      }

      let order = null;
      if (bill.order_id) {
        order = this.orderService.getOrder(bill.order_id);
        if (order.status === 'cancelled') throw alreadyCancelled('Bill', billId);
      }

      // Phase 8: a bill with recorded payments (e.g. partial Khata collections)
      // cannot be cancelled — collected money has no refund path. The owner
      // void channel (billing:voidBill) passes forceVoid: completed payments
      // get a matching 'refunded' row IN THIS TX so the cash ledger nets to
      // zero before the void commits. Refused for everyone else.
      const paidRows = this._one(
        "SELECT COUNT(*) as c FROM payments WHERE bill_id = ? AND status = 'completed'",
        [billId]
      );
      if (Number(paidRows.c) > 0) {
        if (!opts.forceVoid) {
          throw new CommercialDomainError('BILL_HAS_PAYMENTS', `Bill ${billId} has recorded payments and cannot be cancelled`);
        }
        const refundHasPeriod = this._hasColumn('payments', 'period_id');
        const refundPeriodId = refundHasPeriod ? this._currentPeriodId() : null;
        this._exec(
          `INSERT INTO payments (bill_id, amount, method, reference, status, created_at, completed_at${refundHasPeriod ? ', period_id' : ''})
           SELECT bill_id, amount, method, 'bill_void', 'refunded',
                  datetime('now','localtime'), datetime('now','localtime')${refundHasPeriod ? ', ?' : ''}
           FROM payments WHERE bill_id = ? AND status = 'completed'`,
          refundHasPeriod ? [refundPeriodId, billId] : [billId]
        );
      }

      // Expected consumption movements: one per bill item that consumed stock.
      const expected = this._all(
        `SELECT consumption_movement_id FROM bill_items
         WHERE bill_id = ? AND consumption_movement_id IS NOT NULL`,
        [billId]
      );

      // Already-reversed originals are excluded up front: a billed-order
      // resync (syncBillItems teardown) or a prior partial restore leaves an
      // is_reversal=0 bill-stamped movement whose stock is ALREADY back on
      // the counter — voiding it again must not trip ALREADY_REVERSED nor
      // double-restore the same units.
      const movements = this._all(
        `SELECT sm.* FROM stock_movements sm
         WHERE sm.reference_type = 'bill' AND sm.reference_id = ? AND sm.is_reversal = 0
         AND NOT EXISTS (
           SELECT 1 FROM stock_movements r
           WHERE r.related_movement_id = sm.id AND r.is_reversal = 1
         )`,
        [billId]
      );

      // Pre-validate every movement BEFORE mutating anything.
      for (const e of expected) {
        const found = movements.find(m => m.id === e.consumption_movement_id);
        if (!found) {
          // Already reversed outside a void (resync teardown detached the
          // line's stock) — nothing left for this void to restore. Truly
          // missing or unreversed-but-unscanned remains corruption → throw.
          const raw = this._one('SELECT id FROM stock_movements WHERE id = ?', [e.consumption_movement_id]);
          const done = raw && this._one(
            'SELECT COUNT(*) as c FROM stock_movements WHERE related_movement_id = ? AND is_reversal = 1',
            [e.consumption_movement_id]
          );
          if (!raw || Number(done.c) <= 0) throw entityNotFound('StockMovement', e.consumption_movement_id);
        }
      }
      for (const m of movements) {
        if (m.movement_type !== 'out') {
          throw new CommercialDomainError('MALFORMED_MOVEMENT', `Movement ${m.id} is not an OUT movement`);
        }
        if (m.reference_id !== billId) {
          throw new CommercialDomainError('MALFORMED_MOVEMENT', `Movement ${m.id} is not linked to bill ${billId}`);
        }
        if (!(Number(m.quantity) > 0)) throw invalidQuantity(m.quantity);
        const inv = this._one('SELECT id FROM inventory_items WHERE id = ?', [m.inventory_item_id]);
        if (!inv) throw entityNotFound('InventoryItem', m.inventory_item_id);
        const rev = this._one(
          'SELECT COUNT(*) as c FROM stock_movements WHERE related_movement_id = ? AND is_reversal = 1',
          [m.id]
        );
        if (Number(rev.c) > 0) throw alreadyReversed(m.id);
      }

      // Reverse every bill OUT movement — restores counter stock exactly.
      const reversals = [];
      for (const m of movements) {
        const r = this.reversalService.reverseMovement(m.id, {
          referenceType: 'bill',
          referenceId: billId
        });
        reversals.push(r);
      }

      // Cancel the order (existing contract: orders.status='cancelled').
      // paid is a terminal state in the v2 map — voiding a paid bill is a
      // privileged operation that reaches here only via cancelBill/forceVoid,
      // so fall back to the same permissive raw update completePayment uses.
      if (order) {
        if (this.orderService.isValidTransition(order.status, 'cancelled')) {
          this.orderService.transition(order.id, 'cancelled');
        } else {
          this._exec(
            "UPDATE orders SET status='cancelled', updated_at=datetime('now','localtime') WHERE id=?",
            [order.id]
          );
          this._exec(
            `INSERT INTO order_v2_status (order_id, status) VALUES (?, 'cancelled')
             ON CONFLICT(order_id) DO UPDATE SET status='cancelled', updated_at=datetime('now','localtime')`,
            [order.id]
          );
        }
      }

      // Phase 8: bill-level cancellation marker + Khata cleanup.
      // is_voided is now live (PaymentService.getBillState reads it).
      // A pending Khata bill must stop counting as outstanding. v54 adds
      // the actor/reason audit cols — NULL for legacy/staff voids.
      if (this._hasColumn('bills', 'voided_at')) {
        this._exec(
          `UPDATE bills
           SET is_voided = 1,
               khata_status = CASE WHEN khata_status = 'pending' THEN 'cancelled' ELSE khata_status END,
               voided_by = ?, voided_at = datetime('now','localtime'), void_reason = ?
           WHERE id = ?`,
          [opts.voidedBy ?? null, opts.voidReason ?? null, billId]
        );
      } else {
        this._exec(
          `UPDATE bills
           SET is_voided = 1,
               khata_status = CASE WHEN khata_status = 'pending' THEN 'cancelled' ELSE khata_status END
           WHERE id = ?`,
          [billId]
        );
      }

      // Release the table if no other active order remains (existing IPC logic).
      let tableStatus = null;
      if (order && order.table_id) {
        const next = this._one(
          `SELECT status FROM orders
           WHERE table_id = ? AND id != ? AND status IN ('open','held','billed')
           ORDER BY created_at DESC LIMIT 1`,
          [order.table_id, order.id]
        );
        tableStatus = !next?.status
          ? 'available'
          : next.status === 'billed' ? 'billing' : 'occupied';
        this._exec('UPDATE tables SET status = ? WHERE id = ?', [tableStatus, order.table_id]);
        this._syncMergedMembers(order.table_id, tableStatus);
      }

      return {
        billId,
        orderId: bill.order_id,
        reversedMovements: reversals.length,
        reversalIds: reversals.map(r => r.newMovementId),
        tableStatus
      };
    });
  }

  // Un-void — restores a bill that was voided by mistake. The exact inverse
  // of cancelBill, in one transaction:
  //   1. Each original bill OUT movement was "reversed" by a sibling movement
  //      (is_reversal=1, related_movement_id → original). We re-deduct stock
  //      with a fresh out movement, then re-point BOTH rows so the ledger
  //      reads: original live again, void-reversal + restore-reversal pair
  //      cancelling each other. Nothing is deleted — full audit trail.
  //   2. The synthetic 'refunded' payment rows cancelBill wrote (reference
  //      'bill_void') flip to 'cancelled' — they stop subtracting from the
  //      completed-payment total, so the bill is paid again.
  //   3. Order returns to 'paid' (bill had paid_at) or 'billed' (khata
  //      pending / unpaid), table status recomputed, khata 'cancelled'
  //      flips back to 'pending', is_voided cleared.
  // Guards: refuses when the order already has another live bill (voided
  // then re-billed — restoring would double-charge), and when the bill's
  // movement date sits inside a CLOSED daily register (reopen it first).
  unvoidBill(billId, opts = {}) {
    return this._inTransaction(() => {
      const bill = this._one('SELECT * FROM bills WHERE id = ?', [billId]);
      if (!bill) throw entityNotFound('Bill', billId);
      if (!Number(bill.is_voided)) {
        throw new CommercialDomainError('BILL_NOT_VOIDED', `Bill ${billId} is not voided`);
      }

      // Guard: another live bill on the same order = re-billed after void.
      if (bill.order_id) {
        const other = this._one(
          'SELECT id FROM bills WHERE order_id = ? AND id != ? AND COALESCE(is_voided,0) = 0 LIMIT 1',
          [bill.order_id, billId]
        );
        if (other) {
          throw new CommercialDomainError(
            'ORDER_REBILLED',
            `Order already has live bill #${other.id} — cannot restore a voided bill on a re-billed order`
          );
        }
      }

      // Guard: restoring re-activates the original movements on THEIR date —
      // never mutate a closed register day.
      const moveDate = this._one(
        `SELECT MIN(date(created_at)) AS d FROM stock_movements
         WHERE reference_type = 'bill' AND reference_id = ?`,
        [billId]
      )?.d;
      if (moveDate && this._hasTable('daily_register_reports')) {
        const rep = this._one(
          'SELECT status FROM daily_register_reports WHERE business_date = ?',
          [moveDate]
        );
        if (rep && rep.status === 'closed') {
          throw new CommercialDomainError(
            'DAY_CLOSED',
            `Day ${moveDate} is closed — reopen it first (owner only)`
          );
        }
      }

      // 1. Re-activate every original bill OUT movement.
      const originals = this._all(
        `SELECT * FROM stock_movements
         WHERE reference_type = 'bill' AND reference_id = ? AND is_reversal = 0`,
        [billId]
      );
      let restored = 0;
      for (const m of originals) {
        const rev = this._one(
          `SELECT id FROM stock_movements
           WHERE related_movement_id = ? AND is_reversal = 1
           ORDER BY id DESC LIMIT 1`,
          [m.id]
        );
        if (!rev) continue; // never voided at movement level — already live

        // Skip movements whose reversal came from the resync teardown, not
        // a void: teardown deletes the bill_items row / detaches the links,
        // so re-deducting here would double-consume stock the void never
        // restored.
        const linked = this._one(
          `SELECT 1 FROM bill_items WHERE bill_id = ? AND (consumption_movement_id = ? OR id = ?) LIMIT 1`,
          [billId, m.id, m.bill_item_id ?? -1]
        );
        if (!linked) continue;

        // Re-deduct the same bucket the void restored to (liquor → counter,
        // kitchen → store — mirrors ReversalService's bucket choice).
        const inv = this._one('SELECT is_liquor FROM inventory_items WHERE id = ?', [m.inventory_item_id]);
        const consume = (Number(inv && inv.is_liquor) === 1)
          ? this.stockService.consumeFromCounter.bind(this.stockService)
          : this.stockService.consumeFromStore.bind(this.stockService);
        const res = consume({
          inventoryItemId: m.inventory_item_id,
          quantity: m.quantity,
          referenceType: 'bill',
          referenceId: billId,
          orderItemId: m.order_item_id,
          // bill_item_id stays NULL on purpose: the register money/denominator
          // queries join sm.bill_item_id without is_reversal filters — linking
          // it here would split the bill's amount across the unvoid date.
          billItemId: null,
          reason: 'bill_unvoid',
          allowNegative: true
        });

        // Re-pair the ledger: the void-reversal and the restore-reversal
        // cancel each other; the ORIGINAL movement is live again.
        this._exec(
          'UPDATE stock_movements SET related_movement_id = NULL WHERE id = ?',
          [rev.id]
        );
        this._exec(
          `UPDATE stock_movements SET is_reversal = 1, related_movement_id = ?, reason = 'bill_unvoid' WHERE id = ?`,
          [rev.id, res.movementId]
        );
        restored++;
      }

      // 2. Neutralise the synthetic refund rows cancelBill wrote — the
      // original 'completed' payments count again.
      this._exec(
        `UPDATE payments SET status = 'cancelled'
         WHERE bill_id = ? AND status = 'refunded' AND reference = 'bill_void'`,
        [billId]
      );

      // 3. Order + bill + table.
      if (bill.order_id) {
        const restoreStatus = bill.paid_at ? 'paid' : 'billed';
        this._exec(
          'UPDATE orders SET status = ?, updated_at = datetime(\'now\',\'localtime\') WHERE id = ?',
          [restoreStatus, bill.order_id]
        );
        this._exec(
          `INSERT INTO order_v2_status (order_id, status) VALUES (?, ?)
           ON CONFLICT(order_id) DO UPDATE SET status = excluded.status, updated_at = datetime('now','localtime')`,
          [bill.order_id, restoreStatus]
        );
      }

      if (this._hasColumn('bills', 'voided_at')) {
        this._exec(
          `UPDATE bills
           SET is_voided = 0,
               khata_status = CASE WHEN khata_status = 'cancelled' THEN 'pending' ELSE khata_status END,
               voided_by = NULL, voided_at = NULL, void_reason = NULL
           WHERE id = ?`,
          [billId]
        );
      } else {
        this._exec(
          `UPDATE bills
           SET is_voided = 0,
               khata_status = CASE WHEN khata_status = 'cancelled' THEN 'pending' ELSE khata_status END
           WHERE id = ?`,
          [billId]
        );
      }

      let tableStatus = null;
      const order = bill.order_id ? this.orderService.getOrder(bill.order_id) : null;
      if (order && order.table_id) {
        const next = this._one(
          `SELECT status FROM orders
           WHERE table_id = ? AND status IN ('open','held','billed')
           ORDER BY created_at DESC LIMIT 1`,
          [order.table_id]
        );
        tableStatus = !next?.status
          ? 'available'
          : next.status === 'billed' ? 'billing' : 'occupied';
        this._exec('UPDATE tables SET status = ? WHERE id = ?', [tableStatus, order.table_id]);
        this._syncMergedMembers(order.table_id, tableStatus);
      }

      invalidateStockPools();

      return {
        billId,
        orderId: bill.order_id,
        restoredMovements: restored,
        tableStatus
      };
    });
  }

  // Sales return — credit-note style: the bill stays live and immutable
  // (grand_total never mutates); a sales_returns document records what came
  // back, stock is restored per bill line through compensating IN movements
  // tagged reference_type='sales_return', and money nets through a 'refunded'
  // payment row capped at net collected — any remainder (e.g. an uncollected
  // Khata balance) reduces what the customer owes instead of paying out.
  returnBillItems({ billId, items, returnedBy = null, reason = null, refundMethod = 'cash', idempotencyKey = null }) {
    return this._inTransaction(() => {
      const bill = this._one('SELECT * FROM bills WHERE id = ?', [billId]);
      if (!bill) throw entityNotFound('Bill', billId);
      if (Number(bill.is_voided)) {
        throw new CommercialDomainError('BILL_VOIDED', `Bill ${billId} is voided — returns do not apply`);
      }
      if (!Array.isArray(items) || !items.length) {
        throw new CommercialDomainError('MISSING_ITEMS', 'items are required');
      }

      this.idempotency.ensureTable();
      if (idempotencyKey) {
        const idem = this.idempotency.replayOrReserve(idempotencyKey, 'sales_return', { billId, items, refundMethod });
        if (idem.replay) return idem.result;
      }

      // ---- Validate lines against the per-line return cap ----------------
      const lines = [];
      for (const it of items) {
        const billItemId = Number(it.bill_item_id ?? it.billItemId);
        const qty = Number(it.quantity ?? it.qty);
        const bi = Number.isFinite(billItemId)
          ? this._one('SELECT * FROM bill_items WHERE id = ? AND bill_id = ?', [billItemId, billId])
          : null;
        if (!bi) throw entityNotFound('BillItem', billItemId);
        if (!(qty > 0)) throw invalidQuantity(qty);
        const remain = Number(bi.quantity) - Number(bi.returned_quantity || 0);
        if (qty > remain + 0.0005) {
          throw new CommercialDomainError(
            'RETURN_EXCEEDS_REMAINING',
            `${bi.item_name_snapshot}: only ${remain} returnable (billed ${bi.quantity})`
          );
        }
        lines.push({ bi, qty });
      }

      // ---- Money math ---------------------------------------------------
      // line_totals exclude bill-level discount/tax, so the refund is the
      // customer's proportional share of what was actually paid/owed —
      // discount AND tax ride the share automatically.
      const billSubtotal = Number(bill.subtotal) || 0;
      const billGrand = Number(bill.grand_total) || 0;
      const taxCols = (Number(bill.gst_amount) || 0) + (Number(bill.liquor_excise_amount) || 0);
      let returnedSubtotal = 0;
      for (const { bi, qty } of lines) returnedSubtotal += Number(bi.unit_price) * qty;
      const share = billSubtotal > 0 ? Math.min(1, returnedSubtotal / billSubtotal) : 0;
      const grandTotal = Math.round(billGrand * share * 100) / 100;
      const taxReversal = Math.round(taxCols * share * 100) / 100;

      const paidRow = this._one(
        `SELECT COALESCE(SUM(CASE WHEN status = 'completed' THEN amount ELSE 0 END),0) AS completed,
                COALESCE(SUM(CASE WHEN status = 'refunded' THEN amount ELSE 0 END),0) AS refunded
           FROM payments WHERE bill_id = ?`,
        [billId]
      );
      const netCollected = Math.max(0, Number(paidRow.completed) - Number(paidRow.refunded));
      const refundAmount = Math.min(grandTotal, netCollected);
      const method = ['cash', 'upi', 'card'].includes(refundMethod) ? refundMethod : 'cash';

      const returnNumber = this.billService.allocateNextBillNumber('RTN');
      const returnHasPeriod = this._hasColumn('sales_returns', 'period_id');
      const returnPeriodId = returnHasPeriod ? this._currentPeriodId() : null;
      this._exec(
        `INSERT INTO sales_returns
           (return_number, bill_id, order_id, subtotal, tax_reversal, grand_total,
            refund_method, reason, returned_by, idempotency_key, created_at${returnHasPeriod ? ', period_id' : ''})
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now','localtime')${returnHasPeriod ? ', ?' : ''})`,
        [returnNumber, billId, bill.order_id,
         Math.round(returnedSubtotal * 100) / 100, taxReversal, grandTotal,
         refundAmount > 0.0005 ? method : 'khata_adjust',
         reason ? String(reason).slice(0, 200) : null, returnedBy, idempotencyKey,
         ...(returnHasPeriod ? [returnPeriodId] : [])]
      );
      const returnId = this._lastId();

      // ---- Lines: return items + stock restore + accumulate -------------
      const restoredMovements = [];
      for (const { bi, qty } of lines) {
        const lineTotal = Number(bi.unit_price) * qty;
        this._exec(
          `INSERT INTO sales_return_items
             (return_id, bill_item_id, menu_item_id, inventory_item_id,
              item_name, quantity, unit_price, line_total)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [returnId, bi.id, bi.menu_item_id, bi.inventory_item_id,
           bi.item_name_snapshot, qty, bi.unit_price, lineTotal]
        );
        this._exec(
          'UPDATE bill_items SET returned_quantity = COALESCE(returned_quantity, 0) + ? WHERE id = ?',
          [qty, bi.id]
        );

        // Stock comes back through the line's OWN consumption movements —
        // peg fractions, recipe ingredients and resolved sub-brand SKUs all
        // restore proportionally; nothing re-derives the resolution.
        const outs = this._all(
          `SELECT id, inventory_item_id, quantity FROM stock_movements
            WHERE bill_item_id = ? AND movement_type = 'out' AND is_reversal = 0`,
          [bi.id]
        );
        for (const m of outs) {
          const restoreQty = Number(m.quantity) * (qty / Number(bi.quantity));
          if (!(restoreQty > 0)) continue;
          const inv = this._one('SELECT is_liquor FROM inventory_items WHERE id = ?', [m.inventory_item_id]);
          const restore = (Number(inv && inv.is_liquor) === 1)
            ? this.stockService.addToCounter.bind(this.stockService)
            : this.stockService.addToStore.bind(this.stockService);
          const res = restore({
            inventoryItemId: m.inventory_item_id,
            quantity: restoreQty,
            referenceType: 'sales_return',
            referenceId: returnId,
            orderItemId: bi.order_item_id,
            billItemId: bi.id,
            reason: 'sales_return'
          });
          restoredMovements.push(res.movementId);
        }
      }

      // ---- Money out ----------------------------------------------------
      // 'refunded' rows net against 'completed' exactly like the void path.
      // Zero on an uncollected Khata bill → refund_method 'khata_adjust'
      // recorded on the return; outstanding reduces via grand_total −
      // returned_total − completed (khata summary + collectKhata read it).
      if (refundAmount > 0.0005) {
        this._exec(
          `INSERT INTO payments (bill_id, amount, method, reference, status, created_at, completed_at)
           VALUES (?, ?, ?, ?, 'refunded', datetime('now','localtime'), datetime('now','localtime'))`,
          [billId, refundAmount, method, `sales_return:${returnId}`]
        );
        if (netCollected - refundAmount <= 0.001) {
          this._exec('UPDATE bills SET paid_at = NULL WHERE id = ?', [billId]);
        }
      }

      const result = {
        returnId,
        returnNumber,
        billId,
        billNumber: bill.bill_number,
        itemCount: lines.length,
        refundTotal: grandTotal,
        refundAmount,
        khataCredit: Math.round((grandTotal - refundAmount) * 100) / 100,
        restoredMovements: restoredMovements.length
      };
      if (idempotencyKey) this.idempotency.storeResult(idempotencyKey, result);
      return result;
    });
  }

  // Phase 8 — atomic payment completion.
  // Money settlement only — NEVER touches stock. Cash/UPI/Card record a
  // payments row via PaymentService; Khata records no payment row (no money
  // received — collection happens later via PaymentService.collectKhata).
  //
  // Partial payments: when `amount` is supplied and is less than the
  // remaining balance, only the payment row is recorded — the order stays
  // 'billed', paid_at stays unset, and the table is NOT released. Order→paid
  // and table release happen only once completed payments cover grand_total.
  completePayment({ billId, paymentMethod = 'cash', khataCustomerName = null, khataCustomerId = null, collectedBy = null, amount = null, idempotencyKey = null, paymentReference = null }) {
    // 'room' = charged to a lodging folio — recorded as a payments row with
    // reference 'lodging:bills:<id>' so reports can split it out (§10.3: not
    // drawer money). Only lodging:chargeBillToRoom may settle this method —
    // the billing:completePayment channel rejects it directly.
    const VALID_METHODS = new Set(['cash', 'upi', 'card', 'khata', 'room']);
    if (!VALID_METHODS.has(paymentMethod)) {
      throw new CommercialDomainError('INVALID_PAYMENT_METHOD', `Invalid payment method: ${paymentMethod}`);
    }

    return this._inTransaction(() => {
      const bill = this._one('SELECT * FROM bills WHERE id = ?', [billId]);
      if (!bill) throw entityNotFound('Bill', billId);
      if (bill.is_voided) throw alreadyCancelled('Bill', billId);

      const order = bill.order_id ? this.orderService.getOrder(bill.order_id) : null;
      if (order && order.status === 'cancelled') throw alreadyCancelled('Bill', billId);

      const wasAlreadyPaid = order ? order.status === 'paid' : !!bill.paid_at;
      let paymentId = null;

      if (!wasAlreadyPaid) {
        const isKhata = paymentMethod === 'khata';
        if (isKhata) {
          // Credit sale: no money received — no payments row. paid_at marks
          // bill finalization (V1 contract); khata_status tracks collection.
          // Khata remains a whole-bill action — partial khata is not supported.
          this._exec(
            `UPDATE bills
             SET paid_at = datetime('now','localtime'),
                 payment_method = 'khata',
                 khata_status = 'pending',
                 khata_customer_name = ?
             WHERE id = ?`,
            [khataCustomerName || bill.khata_customer_name || 'Customer', billId]
          );
          // Link the khata bill to a picked customer when the column exists.
          try {
            if (khataCustomerId != null) {
              this._exec('UPDATE bills SET customer_id = ? WHERE id = ?', [khataCustomerId, billId]);
            }
          } catch { /* customer_id column absent on older schemas */ }
        } else {
          // Record the payment through the domain service (validates amount,
          // voided/paid state, overpayment) then stamp the method.
          const completed = this.paymentService._totalCompleted(billId);
          const remaining = Number(bill.grand_total) - completed;
          if (remaining > 0.001) {
            // amount omitted/null → existing full-settlement behavior.
            // amount supplied → record exactly that amount; PaymentService
            // rejects zero/negative/overpayment authoritatively.
            const payAmount = (amount === null || amount === undefined)
              ? remaining
              : Number(amount);
            const p = this.paymentService.payBill({
              billId,
              amount: payAmount,
              method: paymentMethod,
              reference: paymentReference || null,
              collectedBy,
              orderId: bill.order_id,
              idempotencyKey: paymentMethod === 'khata' ? null : idempotencyKey
            });
            paymentId = p.paymentId;
          } else {
            // Legacy bill already covered by backfilled payments — settle paid_at.
            this._exec("UPDATE bills SET paid_at = datetime('now','localtime') WHERE id = ?", [billId]);
          }
          this._exec('UPDATE bills SET payment_method = ? WHERE id = ?', [paymentMethod, billId]);
        }
      }

      // Derived post-payment state — the payments ledger is authoritative.
      // Khata finalizes the bill immediately (credit sale, no payment rows),
      // so it is always treated as fully settled here.
      const paidTotal = this.paymentService._totalCompleted(billId);
      const isKhataBill = paymentMethod === 'khata' || bill.khata_status === 'pending';
      const fullyPaid = isKhataBill
        ? true
        : paidTotal >= Number(bill.grand_total) - 0.001;
      const remainingAfter = Math.max(0, Number(bill.grand_total) - paidTotal);

      // PARTIAL PAYMENT GUARD: a non-khata bill that is not fully covered
      // stops here — payment row recorded, nothing else changes. Order stays
      // 'billed', paid_at stays unset, table keeps its current status.
      if (!fullyPaid) {
        return {
          billId,
          orderId: bill.order_id,
          paymentId,
          paymentMethod,
          alreadyPaid: false,
          partiallyPaid: true,
          fullyPaid: false,
          paidTotal,
          remaining: remainingAfter,
          tableStatus: null
        };
      }

      // Order -> paid via domain transition (billed→paid); legacy states fall
      // back to a raw update to preserve the permissive V1 contract.
      if (order && order.status !== 'paid') {
        if (this.orderService.isValidTransition(order.status, 'paid')) {
          this.orderService.transition(order.id, 'paid');
        } else {
          this._exec(
            "UPDATE orders SET status='paid', updated_at=datetime('now','localtime') WHERE id=?",
            [order.id]
          );
          this._exec(
            `INSERT INTO order_v2_status (order_id, status) VALUES (?, 'paid')
             ON CONFLICT(order_id) DO UPDATE SET status='paid', updated_at=datetime('now','localtime')`,
            [order.id]
          );
        }
      }

      // Table release — recomputed from ALL remaining active orders so other
      // open/held/billed orders on the same table keep it occupied/billing.
      // Independent billed orders are NEVER cancelled here: each bill on a
      // table is paid and cancelled on its own.
      let tableStatus = null;
      if (order && order.table_id) {
        const next = this._one(
          `SELECT status FROM orders
           WHERE table_id = ? AND id != ? AND status IN ('open','held','billed')
           ORDER BY created_at DESC LIMIT 1`,
          [order.table_id, order.id]
        );
        tableStatus = !next?.status
          ? 'available'
          : next.status === 'billed' ? 'billing' : 'occupied';
        this._exec('UPDATE tables SET status = ? WHERE id = ?', [tableStatus, order.table_id]);
        this._syncMergedMembers(order.table_id, tableStatus);
      }

      return {
        billId,
        orderId: bill.order_id,
        paymentId,
        paymentMethod,
        alreadyPaid: wasAlreadyPaid,
        partiallyPaid: false,
        fullyPaid: true,
        paidTotal,
        remaining: remainingAfter,
        tableStatus
      };
    });
  }

  // Post-bill item resync — order_items is the live draft and post-bill cart
  // edits (replaceItems/updateItem/removeItem/addItems) rebuild it. Without
  // this, bills.subtotal/grand_total and bill_items stay frozen at bill time
  // while the item list moves: the pay modal shows cart-total vs bill-remaining
  // mismatch, VAT/excise attribute phantom sale lines, and a removed item's
  // claimed stock never returns. Called INSIDE the caller's transaction
  // (orders.js wraps the item mutation); everything here joins that tx.
  //
  // Contract: the LIVE (non-voided) bill always mirrors order_items —
  // money, snapshots, and stock consumption all follow the current items.
  // No-op when the order has no live bill. Returns { billId, grandTotal }
  // or null.
  resyncBillFromOrderItems(orderId) {
    if (!orderId) return null;
    const bill = this._one(
      'SELECT * FROM bills WHERE order_id = ? AND COALESCE(is_voided,0) = 0 ORDER BY id DESC LIMIT 1',
      [orderId]
    );
    if (!bill) return null;

    const miHasLiquor = this._hasColumn('menu_items', 'is_liquor');
    const invHasLiquor = this._hasColumn('inventory_items', 'is_liquor');

    // Current items enriched for tax + stock resolution — the DB is the
    // source of truth here (same fields generateBill derives from the
    // renderer payload: category/is_liquor for tax, inv link + peg for stock).
    const items = this._all(
      `SELECT oi.id AS order_item_id, oi.menu_item_id, oi.item_name AS name,
              oi.quantity, oi.unit_price,
              mi.category_id, mi.inventory_item_id AS mi_inv_id, mi.peg_size_ml,
              ${miHasLiquor ? 'mi.is_liquor' : 'NULL'} AS mi_liquor,
              ${invHasLiquor ? 'inv.is_liquor' : 'NULL'} AS inv_liquor,
              inv.bottle_size_ml AS inv_bottle_size
       FROM order_items oi
       LEFT JOIN menu_items mi ON mi.id = oi.menu_item_id
       LEFT JOIN inventory_items inv ON inv.id = mi.inventory_item_id
       WHERE oi.order_id = ?
       ORDER BY oi.id`,
      [orderId]
    );
    for (const it of items) {
      it.is_liquor = !!(Number(it.mi_liquor) === 1 || Number(it.inv_liquor) === 1);
      it.category_id = it.category_id || null;
    }

    // ---- Match existing snapshots to live lines -------------------------
    // order_item_id is unstable (replaceItems re-inserts the whole list) so
    // match by content first, id last. A matched line keeps its consumption
    // when qty is unchanged — a price-only edit never touches stock.
    const pool = this._all('SELECT * FROM bill_items WHERE bill_id = ? ORDER BY id', [bill.id]);
    const take = (pred) => {
      const i = pool.findIndex(pred);
      return i >= 0 ? pool.splice(i, 1)[0] : null;
    };
    const removed = []; // snapshots leaving the bill → stock teardown
    const added = [];   // order lines needing a snapshot + consumption
    const keptPairs = [];

    for (const item of items) {
      const sameLine = (b) => Number(b.menu_item_id) === Number(item.menu_item_id)
        && Number(b.quantity) === Number(item.quantity)
        && Number(b.unit_price) === Number(item.unit_price);
      let bi = take(b => b.order_item_id === item.order_item_id && sameLine(b));
      if (!bi) bi = take(sameLine);
      if (!bi) bi = take(b => b.order_item_id === item.order_item_id);
      if (!bi && item.menu_item_id != null) {
        bi = take(b => b.menu_item_id != null && Number(b.menu_item_id) === Number(item.menu_item_id));
      }
      if (!bi) { added.push(item); continue; }
      if (Number(bi.quantity) !== Number(item.quantity)) {
        // Qty changed — stock was claimed at the OLD qty, so this line is
        // torn down and rebuilt at the new qty (stock stays exact).
        removed.push(bi);
        added.push(item);
        continue;
      }
      keptPairs.push({ bi, item });
    }
    removed.push(...pool); // unmatched snapshots leave the bill

    // Price/identity-only updates — repoint order_item_id (replaceItems
    // rebuild created fresh ids) and restamp money/name. Stock untouched:
    // qty is identical so consumption is still correct.
    for (const { bi, item } of keptPairs) {
      this._exec(
        `UPDATE bill_items
         SET order_item_id = ?, unit_price = ?, line_total = ?, item_name_snapshot = ?
         WHERE id = ?`,
        [item.order_item_id, item.unit_price, item.quantity * item.unit_price, item.name, bi.id]
      );
      // Carry the consumption audit stamp onto the new order_items row.
      try {
        this._exec(
          'UPDATE order_items SET consumed_quantity = ?, consumed_at = ?, consumption_movement_id = ? WHERE id = ?',
          [bi.consumed_quantity, bi.consumed_at, bi.consumption_movement_id, item.order_item_id]
        );
      } catch (_) { /* consumed_* cols absent on older schemas */ }
    }

    // ---- Teardown: lines leaving the bill return their stock ------------
    // Every movement the line owns is reversed: claimed order pours, direct
    // bill consumption, recipe ingredient outs. bill_item_id is detached so
    // the delete leaves no dangling link; the reversal rows keep
    // reference_type='bill' so excise still attributes the pair to the bill.
    for (const bi of removed) {
      const moves = this._all(
        `SELECT id FROM stock_movements
         WHERE is_reversal = 0
           AND (bill_item_id = ? OR (reference_type = 'bill' AND reference_id = ? AND order_item_id = ?))`,
        [bi.id, bi.bill_id, bi.order_item_id]
      );
      const seen = new Set();
      for (const m of moves) {
        if (seen.has(m.id)) continue;
        seen.add(m.id);
        try {
          this.reversalService.reverseMovement(m.id, { referenceType: 'bill', referenceId: bi.bill_id });
        } catch (_) { /* already reversed / non-reversible — detach anyway */ }
        this._exec('UPDATE stock_movements SET bill_item_id = NULL WHERE id = ?', [m.id]);
      }
      // Legacy rows may not stamp bill_item_id on the stamped movement itself.
      if (bi.consumption_movement_id && !seen.has(bi.consumption_movement_id)) {
        try {
          this.reversalService.reverseMovement(bi.consumption_movement_id, { referenceType: 'bill', referenceId: bi.bill_id });
        } catch (_) { /* already reversed */ }
        this._exec('UPDATE stock_movements SET bill_item_id = NULL WHERE id = ?', [bi.consumption_movement_id]);
      }
      this._exec('DELETE FROM bill_items WHERE id = ?', [bi.id]);
    }

    // ---- Rebuild: new/changed lines snapshot + consume ------------------
    // Same sequence as generateBill: resolve the SKU, snapshot, then claim
    // order pours first and consume only the shortfall. Stock failures are
    // non-blocking (a sale never dies on a stock number).
    for (const item of added) {
      if (!Number.isFinite(Number(item.quantity)) || Number(item.quantity) <= 0) continue;
      let resolvedInvId = null;
      let inv = null;
      try {
        inv = item.mi_inv_id ? this._getInventoryItem(item.mi_inv_id) : null;
        resolvedInvId = this._resolvePegSource(inv, item.quantity, item.peg_size_ml, item.inv_bottle_size);
      } catch (_) { /* unlinked/broken inventory ref — snapshot still records the line */ }
      const billItemId = this.snapshotService.createSnapshot({
        billId: bill.id,
        orderItemId: item.order_item_id,
        menuItemId: item.menu_item_id,
        inventoryItemId: resolvedInvId,
        itemNameSnapshot: item.name,
        quantity: item.quantity,
        unitPrice: item.unit_price,
        discount: 0,
        tax: 0,
        lineTotal: item.quantity * item.unit_price,
        pegSizeMl: item.peg_size_ml,
        bottleSizeMl: item.inv_bottle_size || null
      });
      try {
        if (resolvedInvId || this.consumptionService.hasRecipeForMenuItem(item.menu_item_id)) {
          const claim = resolvedInvId
            ? this.consumptionService.claimOrderPoursForBillItem(billItemId, orderId)
            : { claimed: 0 };
          if (!claim.claimed) this.consumptionService.consumeForBillItem(billItemId);
        }
      } catch (e) {
        console.warn(`Bill resync consumption failed for bill item ${billItemId}: ${e.message}`);
      }
    }

    // ---- Totals ----------------------------------------------------------
    // Same math as generateBill (TaxService.compute), but the bill keeps the
    // rates/discount it was issued with — a settings change later must never
    // retro-reprice an existing bill.
    const lineSum = (list) => list.reduce((s, i) => s + (Number(i.unit_price) || 0) * (Number(i.quantity) || 0), 0);
    const subtotal = lineSum(items);
    const foodSubtotal = lineSum(items.filter(i => !i.is_liquor));
    const liquorSubtotal = lineSum(items.filter(i => i.is_liquor));

    // Discount re-derived from the bill's own type/value: percent follows
    // the new subtotal, fixed clamps into [0, subtotal].
    const dtype = String(bill.discount_type || 'none');
    const rawDisc = dtype === 'percent'
      ? subtotal * (Number(bill.discount_value) || 0) / 100
      : dtype === 'fixed'
        ? Number(bill.discount_value) || 0
        : Number(bill.discount_amount) || 0;
    const discountAmount = Math.min(Math.max(rawDisc, 0), subtotal);

    const foodPct = bill.food_gst_percent != null
      ? Number(bill.food_gst_percent)
      : (bill.gst_percent != null ? Number(bill.gst_percent) : this._setting('food_gst_percent', 5));
    const liquorPct = bill.liquor_excise_percent != null
      ? Number(bill.liquor_excise_percent)
      : this._setting('liquor_gst_percent', 28);
    const tax = this.taxService.compute(
      items.map(i => ({
        quantity: i.quantity,
        unit_price: i.unit_price,
        category_id: i.category_id,
        is_liquor: i.is_liquor,
      })),
      { discountAmount, foodPct, liquorPct }
    );
    const grandTotal = (subtotal - discountAmount) + tax.total;

    this._exec(
      `UPDATE bills
       SET subtotal = ?, food_subtotal = ?, liquor_subtotal = ?,
           gst_amount = ?, food_gst_amount = ?, liquor_excise_amount = ?,
           discount_amount = ?, grand_total = ?
       WHERE id = ?`,
      [subtotal, foodSubtotal, liquorSubtotal,
       tax.food, tax.food, tax.liquor,
       discountAmount, grandTotal, bill.id]
    );
    try {
      if (this._hasColumn('bills', 'tax_profile_id')) {
        this._exec('UPDATE bills SET tax_profile_id = ? WHERE id = ?', [tax.profileId ?? null, bill.id]);
      }
    } catch (_) { /* column absent */ }

    // Leftover unclaimed pours (post-bill sends, or pours freed by a qty
    // shrink) are released against the CURRENT items — claimed pours are
    // invisible to reconcile by construction.
    try {
      const { reconcileOrderPours } = require('../../electron/utils/pourConsume');
      reconcileOrderPours(this.db, orderId);
    } catch (_) { /* util absent in stripped harnesses */ }

    // ---- Settle edge -----------------------------------------------------
    // A shrink can push recorded payments past the new total. Derived state
    // already reads 'paid', but order/table stay 'billed'/'billing' and the
    // pay button is gone — the table would strand. Close the loop the same
    // way completePayment does (no new payment row — money already moved).
    const order = this.orderService.getOrder(orderId);
    const paidTotal = this.paymentService._totalCompleted(bill.id);
    if (order && order.status === 'billed' && paidTotal >= grandTotal - 0.001) {
      if (!bill.paid_at) {
        this._exec("UPDATE bills SET paid_at = datetime('now','localtime') WHERE id = ?", [bill.id]);
      }
      if (this.orderService.isValidTransition(order.status, 'paid')) {
        this.orderService.transition(order.id, 'paid');
      } else {
        this._exec(
          "UPDATE orders SET status='paid', updated_at=datetime('now','localtime') WHERE id=?",
          [order.id]
        );
      }
      if (order.table_id) {
        const next = this._one(
          `SELECT status FROM orders
           WHERE table_id = ? AND id != ? AND status IN ('open','held','billed')
           ORDER BY created_at DESC LIMIT 1`,
          [order.table_id, order.id]
        );
        const tableStatus = !next?.status
          ? 'available'
          : next.status === 'billed' ? 'billing' : 'occupied';
        this._exec('UPDATE tables SET status = ? WHERE id = ?', [tableStatus, order.table_id]);
        this._syncMergedMembers(order.table_id, tableStatus);
      }
    }

    return {
      billId: bill.id,
      grandTotal,
      itemCount: items.length,
      removed: removed.length,
      added: added.length
    };
  }
}

module.exports = { BillingTransactionService };
