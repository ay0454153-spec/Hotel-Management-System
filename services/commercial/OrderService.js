// services/commercial/OrderService.js
// Domain state transitions for orders. Does not wire into existing order IPC.
// V2-only states are persisted in order_v2_status; V1 states also update orders.status.

const { BaseService } = require('./BaseService');
const { invalidStateTransition, entityNotFound } = require('./domain-errors');
const { bumpOrderRevision } = require('../../electron/utils/orderRev');

const ORDER_STATES = {
  open: ['kot_sent', 'bar_sent', 'billed', 'cancelled'],
  kot_sent: ['billed', 'cancelled'],
  bar_sent: ['billed', 'cancelled'],
  billed: ['paid', 'voided', 'cancelled'],
  paid: [],
  cancelled: [],
  voided: []
};

// States the V1 orders.status CHECK constraint permits.
const V1_ORDER_STATUSES = new Set(['open', 'held', 'billed', 'paid', 'cancelled']);

class OrderService extends BaseService {
  constructor(db) {
    super(db);
    this._ensureV2Table();
  }

  _ensureV2Table() {
    this._exec(`
      CREATE TABLE IF NOT EXISTS order_v2_status (
        order_id INTEGER PRIMARY KEY NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        status TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
      )
    `);
  }

  getOrder(orderId) {
    const order = this._one(
      `SELECT o.id, o.table_id, o.user_id, o.status as raw_status, o.created_at, o.updated_at,
              COALESCE(v2.status, o.status) as status
       FROM orders o
       LEFT JOIN order_v2_status v2 ON v2.order_id = o.id
       WHERE o.id = ?`,
      [orderId]
    );
    if (!order) throw entityNotFound('Order', orderId);
    return order;
  }

  isValidTransition(from, to) {
    return (ORDER_STATES[from] || []).includes(to);
  }

  getAllowedTransitions(from) {
    return ORDER_STATES[from] || [];
  }

  transition(orderId, toState) {
    return this._inTransaction(() => {
      const order = this.getOrder(orderId);
      if (order.status === toState) return order;
      if (!this.isValidTransition(order.status, toState)) {
        throw invalidStateTransition(order.status, toState);
      }

      if (V1_ORDER_STATUSES.has(toState)) {
        this._exec(
          'UPDATE orders SET status = ?, updated_at = datetime(\'now\',\'localtime\') WHERE id = ?',
          [toState, orderId]
        );
      }

      this._exec(
        `INSERT INTO order_v2_status (order_id, status) VALUES (?, ?)
         ON CONFLICT(order_id) DO UPDATE SET status = excluded.status, updated_at = datetime('now','localtime')`,
        [orderId, toState]
      );

      // Status IS an order mutation — replaceItems uses the revision counter
      // as its optimistic-write check, so transitions must advance it.
      bumpOrderRevision(this.db, orderId);

      return { ...order, status: toState };
    });
  }
}

module.exports = { OrderService, ORDER_STATES };
