// services/commercial/BillService.js
// Domain state and number allocation for bills. No IPC wiring.

const { BaseService } = require('./BaseService');
const { CommercialDomainError } = require('./domain-errors');
const { entityNotFound } = require('./domain-errors');

const BILL_STATES = ['unpaid', 'partially_paid', 'paid', 'refunded', 'voided'];

class BillService extends BaseService {
  getBill(billId) {
    const bill = this._one('SELECT * FROM bills WHERE id = ?', [billId]);
    if (!bill) throw entityNotFound('Bill', billId);
    return bill;
  }

  _paymentTotals(billId) {
    const completed = this._one(
      "SELECT COALESCE(SUM(CASE WHEN status = 'completed' THEN amount ELSE 0 END), 0) as total FROM payments WHERE bill_id = ?",
      [billId]
    ).total;
    const refunds = this._one(
      "SELECT COALESCE(SUM(CASE WHEN status = 'refunded' THEN amount ELSE 0 END), 0) as total FROM payments WHERE bill_id = ?",
      [billId]
    ).total;
    return { completed: Number(completed), refunds: Number(refunds) };
  }

  getBillState(billId) {
    const b = this.getBill(billId);
    if (b.is_voided) return 'voided';
    const { completed, refunds } = this._paymentTotals(billId);
    const total = Number(b.grand_total);
    if (refunds > 0 && (completed - refunds) <= 0) return 'refunded';
    if (completed >= total) return 'paid';
    if (completed > 0) return 'partially_paid';
    return 'unpaid';
  }

  canReceivePayment(billId) {
    const s = this.getBillState(billId);
    return s !== 'voided' && s !== 'paid' && s !== 'refunded';
  }

  canBeVoided(billId) {
    return this.getBillState(billId) === 'unpaid';
  }

  canBeRefunded(billId) {
    return this.getBillState(billId) === 'paid';
  }

  allocateNextBillNumber(prefix = 'BILL') {
    // Canonical convention: bill_sequences stores the DISPLAY prefix ending in
    // the separator ('BILL-'), matching the existing 'BILL-0035' bill format.
    // Any input ('BILL', 'BILL-', 'B-') is normalized to that single-dash form.
    // Render `${prefix}${n}` with a minimum of 4 zero-padded digits -> 'BILL-0036'.
    // padStart(4) never truncates, so 'BILL-10000' and beyond remain valid.
    const p = (String(prefix || 'BILL').replace(/-+$/, '') || 'BILL') + '-';
    return this._inTransaction(() => {
      let row = this._one('SELECT next_number FROM bill_sequences WHERE prefix = ?', [p]);
      if (!row) {
        // Self-heal: a missing sequence row must not brick billing. Seed it from
        // the highest existing bill number for this prefix (1 when none) — same
        // derivation as migration v26. Covers wiped seeds and data-reset rows.
        const maxRow = this._one(
          'SELECT MAX(CAST(SUBSTR(bill_number, ?) AS INTEGER)) m FROM bills WHERE bill_number LIKE ?',
          [p.length + 1, p + '%']
        );
        const seedNext = (Number(maxRow?.m) || 0) + 1;
        this._exec(
          "INSERT INTO bill_sequences (prefix, next_number, updated_at) VALUES (?, ?, datetime('now','localtime'))",
          [p, seedNext]
        );
        row = { next_number: seedNext };
      }
      const n = Number(row.next_number);
      this._exec(
        'UPDATE bill_sequences SET next_number = ?, updated_at = datetime(\'now\',\'localtime\') WHERE prefix = ?',
        [n + 1, p]
      );
      return `${p}${String(n).padStart(4, '0')}`;
    });
  }

  createBill({
    orderId,
    billNumber,
    subtotal = 0,
    foodSubtotal = 0,
    liquorSubtotal = 0,
    gstPercent = 5,
    gstAmount = 0,
    foodGstPercent = 5,
    foodGstAmount = 0,
    liquorExcisePercent = 0,
    liquorExciseAmount = 0,
    discountType = 'none',
    discountValue = 0,
    discountAmount = 0,
    grandTotal = 0,
    paymentMethod = 'cash',
    khataCustomerName = null,
    khataStatus = null,
    createdBy = null
  }) {
    return this._inTransaction(() => {
      this._exec(
        `INSERT INTO bills (
          order_id, bill_number, subtotal, food_subtotal, liquor_subtotal,
          gst_percent, gst_amount, food_gst_percent, food_gst_amount,
          liquor_excise_percent, liquor_excise_amount,
          discount_type, discount_value, discount_amount, grand_total,
          payment_method, khata_customer_name, khata_status,
          billed_at, is_voided, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now','localtime'), 0, ?)`,
        [
          orderId, billNumber, subtotal, foodSubtotal, liquorSubtotal,
          gstPercent, gstAmount, foodGstPercent, foodGstAmount,
          liquorExcisePercent, liquorExciseAmount,
          discountType, discountValue, discountAmount, grandTotal,
          paymentMethod, khataCustomerName, khataStatus, createdBy
        ]
      );
      const billId = this._lastId();
      // Bill lineage — when this order was voided before, the replacement
      // bill carries replaces_bill_id → newest voided sibling. Receipts print
      // "Replaces BILL-XXXX (voided)" and the audit trail keeps the chain.
      // Guarded for schemas pre-dating the v106 column.
      try {
        if (orderId) {
          this._exec(
            `UPDATE bills SET replaces_bill_id = (
               SELECT id FROM bills WHERE order_id = ? AND is_voided = 1 AND id != ?
               ORDER BY id DESC LIMIT 1) WHERE id = ?`,
            [orderId, billId, billId]
          );
        }
      } catch { /* replaces_bill_id column absent on older schemas */ }
      // Link the bill to the order's customer + snapshot the customer's
      // name/phone/address onto the bill (immutable — survives later profile
      // edits). Guarded so it no-ops on schemas lacking the columns.
      try {
        if (orderId) {
          const orderRow = this._one('SELECT customer_id FROM orders WHERE id = ?', [orderId]);
          if (orderRow && orderRow.customer_id != null) {
            const cust = this._one('SELECT name, phone, address FROM customers WHERE id = ?', [orderRow.customer_id]);
            this._exec(
              'UPDATE bills SET customer_id = ?, customer_name = ?, customer_phone = ?, customer_address = ? WHERE id = ?',
              [orderRow.customer_id, cust ? cust.name : null, cust ? cust.phone : null, cust ? cust.address : null, billId]
            );
          }
        }
      } catch { /* customer/snapshot columns absent on older schemas */ }
      return { billId, billNumber, orderId, grandTotal };
    });
  }

  voidBill(billId) {
    return this._inTransaction(() => {
      if (!this.canBeVoided(billId)) {
        throw new CommercialDomainError('BILL_NOT_VOIDABLE', `Bill ${billId} is not voidable`);
      }
      this._exec('UPDATE bills SET is_voided = 1 WHERE id = ?', [billId]);
      return { billId, voided: true };
    });
  }
}

module.exports = { BillService, BILL_STATES };
