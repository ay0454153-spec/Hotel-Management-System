// services/commercial/PurchaseService.js
// Phase 5 — Atomic purchase + stock integration.
// All purchase stock mutations flow through StockService; reversals through ReversalService.
// Purchase IPC must not contain independent stock-accounting logic.

const { BaseService } = require('./BaseService');
const { StockService } = require('../stock/StockService');
const { ReversalService } = require('./ReversalService');
const { normalizeUnit } = require('../stock/RecipeService');
const {
  CommercialDomainError,
  entityNotFound,
  invalidStateTransition,
  invalidQuantity,
  insufficientStock,
  alreadyCancelled
} = require('./domain-errors');

const PURCHASE_STATES = ['draft', 'confirmed', 'paid', 'cancelled'];

class PurchaseService extends BaseService {
  constructor(db) {
    super(db);
    this.stockService = new StockService(db);
    this.reversalService = new ReversalService(db);
  }

  _getPurchase(purchaseId) {
    const p = this._one('SELECT * FROM purchases WHERE id = ?', [purchaseId]);
    if (!p) throw entityNotFound('Purchase', purchaseId);
    return p;
  }

  _getItems(purchaseId) {
    return this._all('SELECT * FROM purchase_items WHERE purchase_id = ?', [purchaseId]);
  }

  _validateItemQuantity(it) {
    const q = Number(it.quantity);
    if (typeof it.quantity !== 'number' && typeof it.quantity !== 'string') {
      throw invalidQuantity(it.quantity);
    }
    if (!Number.isFinite(q) || q <= 0) {
      throw invalidQuantity(it.quantity);
    }
    return q;
  }

  _validateInventoryItem(it) {
    if (it.inventory_item_id === null || it.inventory_item_id === undefined) {
      // Non-stock line item (V1 allows purchase lines not linked to inventory).
      return false;
    }
    const inv = this._one('SELECT id FROM inventory_items WHERE id = ?', [it.inventory_item_id]);
    if (!inv) {
      throw entityNotFound('InventoryItem', it.inventory_item_id);
    }
    return true;
  }

  // draft -> confirmed. Atomic: all items added to store + IN movements + status update, or nothing.
  confirmPurchase(purchaseId) {
    return this._inTransaction(() => {
      const p = this._getPurchase(purchaseId);
      if (p.status === 'cancelled') {
        throw alreadyCancelled('Purchase', purchaseId);
      }
      if (p.status !== 'draft') {
        throw invalidStateTransition(p.status, 'confirmed');
      }

      const items = this._getItems(purchaseId);
      if (items.length === 0) {
        throw new CommercialDomainError('PURCHASE_NO_ITEMS', `Purchase ${purchaseId} has no items`);
      }

      // Validate everything before mutating any stock.
      const stockItems = [];
      for (const it of items) {
        this._validateItemQuantity(it);
        if (this._validateInventoryItem(it)) {
          stockItems.push(it);
        }
      }

      for (const it of stockItems) {
        this.stockService.addToStore({
          inventoryItemId: it.inventory_item_id,
          quantity: Number(it.quantity),
          referenceType: 'purchase',
          referenceId: purchaseId,
          purchaseItemId: it.id
        });
      }

      // Item-master sync — same transaction as the stock movements.
      // cost_per_unit is stored per PURCHASE unit (recipe costing divides by
      // conversion_qty). A line priced in stock units (e.g. Daily Buy qty in
      // PIC) converts up by the pack factor; a line already priced per pack
      // (or per bottle, 'bottles'≡'bottel') keeps its rate unchanged.
      // mrp only fills when the item has none — imported/curated MRPs are
      // never overwritten by a purchase line.
      const canonUnit = (u) => normalizeUnit(u).toLowerCase().replace(/s$/, '');
      for (const it of stockItems) {
        const rate = Number(it.rate) || 0;
        if (rate > 0) {
          const inv = this._one(
            'SELECT unit, purchase_unit, conversion_qty FROM inventory_items WHERE id = ?',
            [it.inventory_item_id]
          );
          const conv = Number(inv?.conversion_qty) || 0;
          const lineU = canonUnit(it.unit), stockU = canonUnit(inv?.unit), packU = canonUnit(inv?.purchase_unit);
          const costRate = (packU && conv > 0 && lineU === stockU && lineU !== packU)
            ? rate * conv : rate;
          this._exec(
            "UPDATE inventory_items SET cost_per_unit = ?, updated_at = datetime('now','localtime') WHERE id = ?",
            [costRate, it.inventory_item_id]
          );
          // Cost effective-date trail — margin/valuation reports resolve
          // cost as-of the sale date. Channel matches the excise pool replay
          // rule exactly: excise-exempt purchase → 'ntp', tracked → 'tp'.
          // Never let the audit insert fail the confirm (cost_history is
          // absent on pre-v116 schemas); channel column may be absent too.
          try {
            this._exec(
              "INSERT INTO cost_history (inventory_item_id, cost_per_unit, recorded_at, source, purchase_item_id, channel) VALUES (?, ?, datetime('now','localtime'), 'purchase', ?, ?)",
              [it.inventory_item_id, costRate, it.id, Number(p.excise_exempt) === 1 ? 'ntp' : 'tp']
            );
          } catch (_) {
            try {
              this._exec(
                "INSERT INTO cost_history (inventory_item_id, cost_per_unit, recorded_at, source, purchase_item_id) VALUES (?, ?, datetime('now','localtime'), 'purchase', ?)",
                [it.inventory_item_id, costRate, it.id]
              );
            } catch (_) { /* audit insert must never fail the confirm */ }
          }
        }
        const mrp = Number(it.mrp) || 0;
        if (mrp > 0) {
          this._exec(
            "UPDATE inventory_items SET mrp = ?, updated_at = datetime('now','localtime') WHERE id = ? AND (mrp IS NULL OR mrp <= 0)",
            [mrp, it.inventory_item_id]
          );
        }
      }

      this._exec('UPDATE purchases SET status = ? WHERE id = ?', ['confirmed', purchaseId]);
      return { purchaseId, status: 'confirmed', itemsAdded: stockItems.length };
    });
  }

  // confirmed -> cancelled. Atomic: full reversal of every original IN movement + status update, or nothing.
  // Original movements remain untouched; reversal rows carry is_reversal=1, related_movement_id, reversal_group_id.
  cancelConfirmedPurchase(purchaseId) {
    return this._inTransaction(() => {
      const p = this._getPurchase(purchaseId);
      if (p.status === 'cancelled') {
        throw alreadyCancelled('Purchase', purchaseId);
      }
      if (p.status !== 'confirmed') {
        throw invalidStateTransition(p.status, 'cancelled');
      }

      const movements = this._all(
        "SELECT * FROM stock_movements WHERE reference_type = 'purchase' AND reference_id = ? AND movement_type = 'in' AND is_reversal = 0 ORDER BY id",
        [purchaseId]
      );

      // Pre-validate reversal safety for ALL movements before mutating anything.
      for (const m of movements) {
        const alreadyReversed = this._one(
          'SELECT COUNT(*) as c FROM stock_movements WHERE related_movement_id = ? AND is_reversal = 1',
          [m.id]
        );
        if (Number(alreadyReversed.c) > 0) {
          throw new CommercialDomainError('ALREADY_REVERSED', `Movement ${m.id} has already been reversed`, { movementId: m.id });
        }
        const inv = this._one('SELECT store_stock FROM inventory_items WHERE id = ?', [m.inventory_item_id]);
        if (!inv) {
          throw entityNotFound('InventoryItem', m.inventory_item_id);
        }
        if (Number(inv.store_stock) < Number(m.quantity)) {
          throw insufficientStock(m.inventory_item_id, inv.store_stock, m.quantity);
        }
      }

      for (const m of movements) {
        this.reversalService.reverseMovement(m.id, {
          referenceType: 'purchase',
          referenceId: purchaseId,
          purchaseItemId: m.purchase_item_id
        });
      }

      this._exec('UPDATE purchases SET status = ? WHERE id = ?', ['cancelled', purchaseId]);
      return { purchaseId, status: 'cancelled', movementsReversed: movements.length };
    });
  }

  // Draft-only full edit: header fields + complete item replacement, atomic.
  // Confirmed/paid/cancelled are locked — stock already moved (or reversed);
  // changing them would corrupt store_stock and the movement ledger.
  updateDraft(purchaseId, data) {
    return this._inTransaction(() => {
      const p = this._getPurchase(purchaseId);
      if (p.status !== 'draft') {
        throw new CommercialDomainError(
          'CANNOT_EDIT_NON_DRAFT',
          `Purchase ${purchaseId} is '${p.status}' and cannot be edited. Only draft purchases may be edited.`,
          { status: p.status }
        );
      }
      const items = data.items || [];
      if (items.length === 0) {
        throw new CommercialDomainError('PURCHASE_NO_ITEMS', `Purchase ${purchaseId} has no items`);
      }
      for (const it of items) {
        this._validateItemQuantity(it);
        this._validateInventoryItem(it);
      }

      const subtotal = items.reduce((s, i) => s + (Number(i.total_amount) || 0), 0);
      const tax_amount = items.reduce((s, i) => s + (Number(i.quantity) || 0) * (Number(i.rate) || 0) * (Number(i.tax_percent) || 0) / 100, 0);
      // Charges-aware payable — must mirror purchases:create or editing a
      // draft silently reverts total_amount to the charge-free subtotal.
      const tcsAmt = subtotal * (Number(data.tcs_percent) || 0) / 100;
      const total = subtotal - (Number(data.discount_amount) || 0) + tcsAmt + (Number(data.extra_charges) || 0) + (Number(data.round_off) || 0);

      const exemptCol = this._hasColumn('purchases', 'excise_exempt');
      const roCol = this._hasColumn('purchases', 'round_off');
      const params = [
        data.supplier_id,
        data.invoice_number || '',
        data.tp_number || '',
        data.tp_date || '',
        data.invoice_date,
        data.due_date || '',
        subtotal,
        tax_amount,
        total,
        data.notes || '',
        data.manual_tp_no || null,
        data.received_date || null,
        data.inward_no || null,
        data.inward_date || null,
        data.paid_amount || 0,
        data.discount_amount || 0,
        data.tcs_percent || 0,
        data.extra_charges || 0,
        data.transporter_name || null,
        data.transporter_address || null,
        data.transporter_route || null,
        data.vehicle_no || null,
        data.driver_name || null,
        data.driver_mobile || null,
        data.driver_license || null,
        data.transporter_city || null,
      ];
      if (exemptCol) params.push(data.excise_exempt ? 1 : 0);
      if (roCol) params.push(Number(data.round_off) || 0);
      params.push(purchaseId);
      this._exec(
        `UPDATE purchases SET supplier_id=?, invoice_number=?, tp_number=?, tp_date=?, invoice_date=?, due_date=?,
          subtotal=?, tax_amount=?, total_amount=?, notes=?,
          manual_tp_no=?, received_date=?, inward_no=?, inward_date=?, paid_amount=?, discount_amount=?, tcs_percent=?, extra_charges=?,
          transporter_name=?, transporter_address=?, transporter_route=?, vehicle_no=?, driver_name=?, driver_mobile=?, driver_license=?, transporter_city=?
          ${exemptCol ? ', excise_exempt=?' : ''}${roCol ? ', round_off=?' : ''} WHERE id=?`,
        params
      );

      // Items are replaced wholesale — drafts have no stock movements yet, so
      // no reversal bookkeeping is needed. ordered_qty (what the PO originally
      // asked for) survives by inventory_item_id so the receive view keeps
      // its Ordered | Received | Δ trail across edits.
      const orderedCol = this._hasColumn('purchase_items', 'ordered_qty');
      const prevOrdered = {};
      if (orderedCol) {
        for (const o of this._all('SELECT inventory_item_id, ordered_qty FROM purchase_items WHERE purchase_id = ?', [purchaseId])) {
          if (o.inventory_item_id && prevOrdered[o.inventory_item_id] === undefined) prevOrdered[o.inventory_item_id] = o.ordered_qty;
        }
      }
      this._exec('DELETE FROM purchase_items WHERE purchase_id = ?', [purchaseId]);
      const iStmt = orderedCol
        ? this.db.prepare(`
          INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount, tp_no, qty_cases, case_size, batch_no, mfg_month, mrp, ordered_qty)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        : this.db.prepare(`
          INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount, tp_no, qty_cases, case_size, batch_no, mfg_month, mrp)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
      // unit sync: a linked line's unit is the inventory item's stock
      // unit — quantity posts raw into store_stock on confirm.
      const uStmt = this.db.prepare('SELECT unit FROM inventory_items WHERE id=?');
      for (const item of items) {
        let unit = item.unit || 'units';
        if (item.inventory_item_id) {
          uStmt.bind([item.inventory_item_id]);
          if (uStmt.step()) {
            const invUnit = uStmt.getAsObject().unit;
            if (invUnit) unit = invUnit;
          }
          uStmt.reset();
        }
        const iParams = [purchaseId, item.inventory_item_id || null, item.item_name, item.quantity, unit, item.rate, item.tax_percent || 0, item.total_amount,
          item.tp_no || null, item.qty_cases ?? null, item.case_size ?? null, item.batch_no || null, item.mfg_month || null, item.mrp ?? null];
        if (orderedCol) iParams.push(item.ordered_qty ?? prevOrdered[item.inventory_item_id] ?? item.quantity);
        iStmt.run(iParams);
      }
      iStmt.free();
      uStmt.free();
      return { purchaseId, updated: true, itemCount: items.length };
    });
  }

  // Only draft purchases may be hard-deleted. Confirmed/paid/cancelled preserve accounting history.
  deletePurchase(purchaseId) {
    return this._inTransaction(() => {
      const p = this._getPurchase(purchaseId);
      if (p.status !== 'draft') {
        throw new CommercialDomainError(
          'CANNOT_DELETE_NON_DRAFT',
          `Purchase ${purchaseId} is '${p.status}' and cannot be deleted. Only draft purchases may be deleted.`,
          { status: p.status }
        );
      }
      this._exec('DELETE FROM purchase_items WHERE purchase_id = ?', [purchaseId]);
      this._exec('DELETE FROM purchases WHERE id = ?', [purchaseId]);
      return { purchaseId, deleted: true };
    });
  }
}

module.exports = { PurchaseService, PURCHASE_STATES };
