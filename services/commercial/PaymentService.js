// services/commercial/PaymentService.js
// Payment domain contract. Payment is separate from bill generation.

const { BaseService } = require('./BaseService');
const { IdempotencyService } = require('./IdempotencyService');
const {
  CommercialDomainError,
  entityNotFound,
  billAlreadyPaid,
  billVoided,
  paymentExceedsTotal,
  invalidAmount,
  alreadyCollected
} = require('./domain-errors');

class PaymentService extends BaseService {
  _idem() { return new IdempotencyService(this.db); }
  _getBill(billId) {
    const bill = this._one('SELECT id, grand_total, is_voided, paid_at FROM bills WHERE id = ?', [billId]);
    if (!bill) throw entityNotFound('Bill', billId);
    return bill;
  }

  _totalCompleted(billId) {
    const r = this._one(
      "SELECT COALESCE(SUM(CASE WHEN status = 'completed' THEN amount ELSE 0 END), 0) as total FROM payments WHERE bill_id = ?",
      [billId]
    );
    return Number(r.total);
  }

  _totalRefunded(billId) {
    const r = this._one(
      "SELECT COALESCE(SUM(CASE WHEN status = 'refunded' THEN amount ELSE 0 END), 0) as total FROM payments WHERE bill_id = ?",
      [billId]
    );
    return Number(r.total);
  }

  getBillState(billId) {
    const b = this._getBill(billId);
    if (b.is_voided) return 'voided';
    const completed = this._totalCompleted(billId);
    const refunds = this._totalRefunded(billId);
    const total = Number(b.grand_total);
    if (refunds > 0 && (completed - refunds) <= 0) return 'refunded';
    if (completed >= total) return 'paid';
    if (completed > 0) return 'partially_paid';
    return 'unpaid';
  }

  getRemaining(billId) {
    const b = this._getBill(billId);
    const completed = this._totalCompleted(billId);
    return Number(b.grand_total) - completed;
  }

  payBill({ billId, amount, method = 'cash', reference = null, collectedBy = null, orderId = null, idempotencyKey = null }) {
    return this._inTransaction(() => {
      if (idempotencyKey) {
        const rep = this._idem().replayOrReserve(idempotencyKey, 'payment',
          { billId, amount, method, reference, orderId });
        if (rep.replay && rep.result) return { ...rep.result, replayed: true };
      }
      if (!Number.isFinite(amount) || amount <= 0) throw invalidAmount(amount);
      const bill = this._getBill(billId);
      if (bill.is_voided) throw billVoided();

      const completed = this._totalCompleted(billId);
      if (completed >= bill.grand_total) throw billAlreadyPaid();

      const remaining = Number(bill.grand_total) - completed;
      if (amount > remaining) throw paymentExceedsTotal(remaining);

      const hasPeriod = this._hasColumn('payments', 'period_id');
      const periodId = hasPeriod ? this._currentPeriodId() : null;
      this._exec(
        `INSERT INTO payments (bill_id, order_id, amount, method, reference, status, created_at, completed_at, collected_by${hasPeriod ? ', period_id' : ''})
         VALUES (?, ?, ?, ?, ?, 'completed', datetime('now','localtime'), datetime('now','localtime'), ?${hasPeriod ? ', ?' : ''})`,
        hasPeriod
          ? [billId, orderId, amount, method, reference, collectedBy, periodId]
          : [billId, orderId, amount, method, reference, collectedBy]
      );
      const paymentId = this._lastId();

      const newCompleted = completed + amount;
      if (newCompleted >= Number(bill.grand_total)) {
        this._exec('UPDATE bills SET paid_at = datetime(\'now\',\'localtime\') WHERE id = ?', [billId]);
        // A paid bill implies a paid order — stamp both so direct payBill
        // callers (completePayment transitions too) can't leave an order
        // 'billed' under a settled bill (INV-7 anomaly).
        if (orderId) {
          this._exec("UPDATE orders SET status='paid', updated_at=datetime('now','localtime') WHERE id = ? AND status = 'billed'", [orderId]);
        } else if (bill.order_id) {
          this._exec("UPDATE orders SET status='paid', updated_at=datetime('now','localtime') WHERE id = ? AND status = 'billed'", [bill.order_id]);
        }
      }

      const result = { paymentId, billId, amount, status: 'completed' };
      if (idempotencyKey) this._idem().storeResult(idempotencyKey, result);
      return result;
    });
  }

  // Phase 8 — atomic Khata collection.
  // Outstanding = immutable grand_total − SUM(completed collection payments).
  // grand_total is NEVER mutated — the original bill amount is preserved and
  // the remaining balance is derived from the payments ledger. Over-collection
  // and double collection are rejected.
  collectKhata({ billId, collectedBy = null, method = 'cash', amount = null, idempotencyKey = null }) {
    return this._inTransaction(() => {
      if (idempotencyKey) {
        const rep = this._idem().replayOrReserve(idempotencyKey, 'khata',
          { billId, collectedBy, method, amount });
        if (rep.replay && rep.result) return { ...rep.result, replayed: true };
      }
      const bill = this._one(
        'SELECT id, order_id, grand_total, is_voided, khata_status, khata_customer_name FROM bills WHERE id = ?',
        [billId]
      );
      if (!bill) throw entityNotFound('Bill', billId);
      if (bill.is_voided) throw billVoided();
      if (bill.khata_status === 'collected') throw alreadyCollected(billId);
      if (bill.khata_status !== 'pending') {
        throw new CommercialDomainError('NOT_KHATA_BILL', `Bill ${billId} is not a pending Khata bill`);
      }

      // Outstanding derived from the payments ledger — grand_total stays intact.
      const collectedSoFar = this._totalCompleted(billId);
      const outstanding = Number(bill.grand_total) - collectedSoFar;
      const collect = (amount === null || amount === undefined) ? outstanding : Number(amount);
      if (!Number.isFinite(collect) || collect <= 0) throw invalidAmount(amount);
      if (collect > outstanding + 0.001) throw paymentExceedsTotal(outstanding);

      // Auditable collection record
      const hasPeriod = this._hasColumn('payments', 'period_id');
      const periodId = hasPeriod ? this._currentPeriodId() : null;
      this._exec(
        `INSERT INTO payments (bill_id, order_id, amount, method, reference, status, created_at, completed_at, collected_by${hasPeriod ? ', period_id' : ''})
         VALUES (?, ?, ?, ?, ?, 'completed', datetime('now','localtime'), datetime('now','localtime'), ?${hasPeriod ? ', ?' : ''})`,
        hasPeriod
          ? [billId, bill.order_id, collect, method, bill.khata_customer_name, collectedBy, periodId]
          : [billId, bill.order_id, collect, method, bill.khata_customer_name, collectedBy]
      );
      const paymentId = this._lastId();

      const remaining = outstanding - collect;
      if (remaining < 0.01) {
        // paid_at = COALESCE — the settlement stamp wins when present (history
        // stays on the bill's own date); a bill that reached full collection
        // without paid_at (older rows / alternate khata paths) gets stamped
        // NOW or it stays invisible to every date(paid_at)-keyed sale list.
        this._exec(
          `UPDATE bills
           SET khata_status = 'collected', collected_at = datetime('now','localtime'),
               paid_at = COALESCE(paid_at, datetime('now','localtime')),
               collected_by = ?, collection_method = ?
           WHERE id = ?`,
          [collectedBy, method, billId]
        );
      }
      // Partial: bill stays 'pending', grand_total untouched, remaining derived
      // from SUM(payments). No grand_total mutation.

      const result = {
        paymentId,
        billId,
        collected: collect,
        remaining: Math.max(0, remaining),
        status: remaining < 0.01 ? 'collected' : 'pending'
      };
      if (idempotencyKey) this._idem().storeResult(idempotencyKey, result);
      return result;
    });
  }

  // Outstanding Khata balance for a bill = grand_total − returned share −
  // completed collections.
  getKhataOutstanding(billId) {
    const bill = this._one('SELECT grand_total FROM bills WHERE id = ?', [billId]);
    if (!bill) throw entityNotFound('Bill', billId);
    const returnedSoFar = this._hasTable('sales_returns')
      ? Number(this._one('SELECT COALESCE(SUM(grand_total),0) t FROM sales_returns WHERE bill_id = ?', [billId])?.t || 0)
      : 0;
    return Math.max(0, Number(bill.grand_total) - returnedSoFar - this._totalCompleted(billId));
  }

  refundPayment({ billId, amount, method = 'cash', reference = null }) {
    return this._inTransaction(() => {
      if (!Number.isFinite(amount) || amount <= 0) throw invalidAmount(amount);
      const state = this.getBillState(billId);
      if (state !== 'paid') {
        throw new CommercialDomainError('BILL_NOT_PAID', `Bill ${billId} must be paid before refund`);
      }
      const completed = this._totalCompleted(billId);
      if (amount > completed) {
        throw new CommercialDomainError('REFUND_EXCEEDS_PAYMENT', 'Refund exceeds total payments');
      }
      const hasPeriod = this._hasColumn('payments', 'period_id');
      const periodId = hasPeriod ? this._currentPeriodId() : null;
      this._exec(
        `INSERT INTO payments (bill_id, amount, method, reference, status, created_at, completed_at${hasPeriod ? ', period_id' : ''})
         VALUES (?, ?, ?, ?, 'refunded', datetime('now','localtime'), datetime('now','localtime')${hasPeriod ? ', ?' : ''})`,
        hasPeriod
          ? [billId, amount, method, reference, periodId]
          : [billId, amount, method, reference]
      );
      const paymentId = this._lastId();

      if (this._totalCompleted(billId) - this._totalRefunded(billId) <= 0) {
        this._exec('UPDATE bills SET paid_at = NULL WHERE id = ?', [billId]);
      }

      return { paymentId, billId, amount, status: 'refunded' };
    });
  }
}

module.exports = { PaymentService };
