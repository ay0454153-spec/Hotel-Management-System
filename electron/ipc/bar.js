// electron/ipc/bar.js
const { ipcMain } = require('electron');
const { getDb, saveDb, flushDbNow } = require('../../database/db');
const { printTicket, resolveTableLabel } = require('../utils/ticketPrint');
const { liveTableLabelSql } = require('../utils/tableLabel');
const { visCond, hasLedger, hasColumn } = require('../utils/ledger');
const { consumeForTicket, clampSendToOrder } = require('../utils/pourConsume');
const { rateFlags } = require('../utils/rateFlags');
const { waiterOrderDenied, waiterScopeSql } = require('../utils/waiterScope');
const { emitChanged } = require('../utils/events');
const { bumpOrderRevision } = require('../utils/orderRev');
const { IdempotencyService } = require('../../services/commercial/IdempotencyService');
const { CommercialDomainError } = require('../../services/commercial/domain-errors');
const { deniedFor } = require('../utils/guard');

function registerBarHandlers() {
  ipcMain.handle('bar:create', async (_, data) => {
    const deny = deniedFor('bar:create');
    if (deny) return deny;
    const db = getDb();
    const { order_id, table_id, bartender_id, idempotency_key } = data;
    let items = data.items;
    try {
      // Validate foreign keys + order liveness — a send on a billed/cancelled
      // order can't claim its pour (billing already ran or is dead), leaving
      // stock out with no sale to attach to. Refuse the ticket outright.
      if (order_id) {
        const orderStmt = db.prepare('SELECT id, status FROM orders WHERE id=?');
        orderStmt.bind([order_id]);
        orderStmt.step();
        const order = orderStmt.getAsObject();
        orderStmt.free();
        if (!order || !order.id) {
          return { success: false, error: 'Invalid order ID' };
        }
        if (!['open', 'held', 'kot_sent', 'bar_sent'].includes(order.status)) {
          return { success: false, error: `Order is ${order.status} — start a new bill to send more items` };
        }
      }

      if (table_id) {
        const tableStmt = db.prepare('SELECT id FROM tables WHERE id=?');
        tableStmt.bind([table_id]);
        tableStmt.step();
        const table = tableStmt.getAsObject();
        tableStmt.free();
        if (!table || !table.id) {
          return { success: false, error: 'Invalid table ID' };
        }
      }

      if (bartender_id) {
        const userStmt = db.prepare('SELECT id FROM users WHERE id=?');
        userStmt.bind([bartender_id]);
        userStmt.step();
        const user = userStmt.getAsObject();
        userStmt.free();
        if (!user || !user.id) {
          return { success: false, error: 'Invalid bartender ID' };
        }
      }

      // Multiple bar orders per order are allowed — each "Send" from POS
      // creates a new ticket with only newly added items. The send IS the
      // physical pour: stock deducts here, tagged reference_type='order'.
      // Billing later claims those movements onto the bill (relink, not
      // re-consume) so overnight book stock matches the shelf and excise
      // attributes the pour to the send day.
      //
      // Phase 0: ticket+items+pour+idempotency run in ONE transaction, so a
      // mid-loop failure can't leave a pour with no ticket. A retry of the
      // same idempotency_key replays the stored result — never a duplicate
      // ticket or a second pour.
      const idem = new IdempotencyService(db);
      let barId = null;
      let clamped = []; // surfaced on the response — must outlive the tx block

      db.run('BEGIN');
      db._inTx = true; // nested service _inTransaction calls join this tx
      try {
        if (idempotency_key) {
          const rep = idem.replayOrReserve(idempotency_key, 'bar', { order_id, table_id, bartender_id, items });
          if (rep.replay && rep.result) {
            db.run('COMMIT');
            db._inTx = false;
            return { success: true, replayed: true, ...rep.result };
          }
        }

        // Server-side sent-quantity authority — clamp each line to the
        // unsent remainder (order_items − Σ kot_items − Σ bar_order_items).
        // A stale renderer delta silently trims to zero instead of dead-ending.
        if (order_id) {
          const c = clampSendToOrder(db, order_id, items, 'bar');
          items = c.items;
          clamped = c.clamped;
        }
        if (!items.length) {
          // Everything was already sent elsewhere — nothing to print/pour,
          // but this IS the correct final state so the client marks sent.
          if (idempotency_key) idem.storeResult(idempotency_key, { barOrderId: null, skippedAll: true });
          db.run('COMMIT');
          db._inTx = false;
          return { success: true, skippedAll: true, clamped };
        }

        const barStmt = db.prepare(
          'INSERT INTO bar_orders (order_id, table_id, bartender_id, status) VALUES (?, ?, ?, ?)'
        );
        barStmt.run([order_id, table_id, bartender_id || null, 'new']);
        barId = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
        barStmt.free();

        const biFlags = hasColumn(db, 'bar_order_items', 'price_overridden');
        const biNotes = hasColumn(db, 'bar_order_items', 'notes');
        const stmt = db.prepare(
          `INSERT INTO bar_order_items (bar_order_id, menu_item_id, item_name, quantity, peg_size, unit_price${biFlags ? ', original_price, price_overridden' : ''}${biNotes ? ', notes' : ''}) VALUES (?, ?, ?, ?, ?, ?${biFlags ? ', ?, ?' : ''}${biNotes ? ', ?' : ''})`
        );
        for (const item of items) {
          const binds = [barId, item.menu_item_id, item.name, item.quantity, item.peg_size || '', item.unit_price ?? null];
          if (biFlags) { const rf = rateFlags(db, item); binds.push(rf.original, rf.flag); }
          if (biNotes) binds.push(String(item.notes || '').slice(0, 120));
          stmt.run(binds);
        }
        stmt.free();

        if (order_id) {
          let orderLedger = 0;
          if (hasLedger(db, 'orders')) {
            const l = db.prepare('SELECT ledger FROM orders WHERE id=?');
            l.bind([order_id]);
            if (l.step()) orderLedger = Number(l.getAsObject().ledger) || 0;
            l.free();
          }
          consumeForTicket(db, { orderId: order_id, items, altLedger: orderLedger === 1 });
          bumpOrderRevision(db, order_id);
        }

        if (idempotency_key) {
          idem.storeResult(idempotency_key, { barOrderId: barId });
        }

        db.run('COMMIT');
        db._inTx = false;
      } catch (txErr) {
        try { db.run('ROLLBACK'); } catch (_) {}
        db._inTx = false;
        if (txErr instanceof CommercialDomainError || txErr?.code) {
          return { success: false, error: txErr.message, code: txErr.code || null };
        }
        throw txErr;
      }

      flushDbNow(); // ticket+pour is a stock commit — must reach disk now, not on the debounce
      emitChanged('service-changed', { scope: 'tickets' }); // history + live boards refresh now, not on the next poll

      // Route the ticket to the bar printer when enabled. bar_orders has no
      // ticket-number column — BOT-<id> is derived, zero schema change.
      // Print failure must NOT fail the ticket.
      const res = { success: true, barOrderId: barId, clamped };
      const ticketLabel = `BOT-${String(barId).padStart(4, '0')}`;
      try {
        let orderType = null;
        if (order_id) {
          const oStmt = db.prepare('SELECT order_type FROM orders WHERE id=?');
          oStmt.bind([order_id]);
          oStmt.step();
          orderType = oStmt.getAsObject()?.order_type || null;
          oStmt.free();
        }
        const pr = await printTicket(db, {
          station: 'bar',
          ticketLabel,
          tableLabel: resolveTableLabel(db, table_id, orderType),
          items,
        });
        if (!pr.printed && !pr.skipped) res.printWarning = `${ticketLabel} did not print: ${pr.error}`;
        else if (pr.error) res.printWarning = `${ticketLabel}: ${pr.error}`;
      } catch (pe) {
        res.printWarning = `${ticketLabel} did not print: ${pe.message}`;
      }
      return res;
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('bar:getAll', (_, statusFilter, dateFilter) => {
    const db = getDb();
    let query = `
      SELECT bo.*,
        ${liveTableLabelSql('t')} as table_number,
        t.floor_name,
        o.order_type,
        o.user_id as order_user_id,
        u.name as bartender_name
      FROM bar_orders bo
      LEFT JOIN tables t ON bo.table_id = t.id
      LEFT JOIN orders o ON bo.order_id = o.id
      LEFT JOIN users u ON bo.bartender_id = u.id
    `;
    const params = [];
    const conditions = [];

    // Alt-register tickets never surface while the register is hidden.
    const barCond = visCond(db, 'orders', 'o');
    if (barCond !== '1=1') conditions.push(barCond);

    const isHistoryDate = dateFilter &&
      dateFilter !== 'today' &&
      dateFilter !== 'all';

    if (statusFilter && statusFilter !== 'all') {
      conditions.push('bo.status = ?');
      params.push(statusFilter);
    } else if (!isHistoryDate) {
      conditions.push("bo.status != 'served'");
    }

    if (dateFilter === 'today') {
      conditions.push(
        "date(bo.created_at) = date('now','localtime')"
      );
    } else if (isHistoryDate) {
      conditions.push('date(bo.created_at) = date(?)');
      params.push(dateFilter);
    }

    if (conditions.length > 0) {
      query += ' WHERE ' + conditions.join(' AND ');
    }
    query += ' ORDER BY bo.created_at DESC, bo.id DESC';

    const stmt = db.prepare(query);
    stmt.bind(params);
    const orders = [];
    while (stmt.step()) {
      const o = stmt.getAsObject();
      const itemsStmt = db.prepare('SELECT * FROM bar_order_items WHERE bar_order_id=?');
      itemsStmt.bind([o.id]);
      const items = [];
      while (itemsStmt.step()) {
        items.push(itemsStmt.getAsObject());
      }
      itemsStmt.free();
      orders.push({ ...o, items });
    }
    stmt.free();
    return orders;
  });

  // History read — every bar ticket in a date range, all statuses (unlike
  // getAll which hides 'served'). Paired with kot:getHistory on ServiceBoard.
  ipcMain.handle('bar:getHistory', (_, range) => {
    const db = getDb();
    try {
      const rf = (range && typeof range === 'object') ? range : {};
      const single = (typeof range === 'string' && range) ? range : null;
      // Local date — toISOString() is UTC, wrong 00:00–05:30 IST.
      const from = rf.from || single || new Date().toLocaleDateString('en-CA');
      const to = rf.to || single || from;

      // Mobile waiter per-order lookups pass order_id — scoped fetch instead
      // of the whole history.
      if (rf.order_id && waiterOrderDenied(db, rf.order_id)) return []; // not their section
      const conditions = rf.order_id
        ? ['bo.order_id = ?']
        : ['date(bo.created_at) BETWEEN date(?) AND date(?)'];
      const params = rf.order_id ? [Number(rf.order_id)] : [from, to];
      const cond = visCond(db, 'orders', 'o');
      if (cond !== '1=1') conditions.push(cond);
      // Waiter scope — date-range history stays inside their section.
      const scope = waiterScopeSql(db, 'o');
      if (scope.sql) { conditions.push(scope.sql.replace(/^\s*AND\s*/, '')); params.push(...scope.params); }

      const stmt = db.prepare(`
        SELECT bo.id, bo.order_id, bo.status, bo.created_at,
          ${liveTableLabelSql('t')} as table_number, t.floor_name,
          o.order_type, u.name as bartender_name,
          (SELECT b.bill_number FROM bills b
            WHERE b.order_id = bo.order_id ORDER BY b.id DESC LIMIT 1) as linked_bill_number,
          (SELECT b.id FROM bills b
            WHERE b.order_id = bo.order_id ORDER BY b.id DESC LIMIT 1) as linked_bill_id,
          (SELECT b.is_voided FROM bills b
            WHERE b.order_id = bo.order_id ORDER BY b.id DESC LIMIT 1) as linked_bill_voided
        FROM bar_orders bo
        LEFT JOIN tables t ON bo.table_id = t.id
        LEFT JOIN orders o ON bo.order_id = o.id
        LEFT JOIN users u ON bo.bartender_id = u.id
        WHERE ${conditions.join(' AND ')}
        ORDER BY bo.created_at DESC
      `);
      stmt.bind(params);
      const orders = [];
      while (stmt.step()) {
        const o = stmt.getAsObject();
        const itemsStmt = db.prepare('SELECT * FROM bar_order_items WHERE bar_order_id=? ORDER BY id');
        itemsStmt.bind([o.id]);
        const items = [];
        while (itemsStmt.step()) items.push(itemsStmt.getAsObject());
        itemsStmt.free();
        orders.push({ ...o, items });
      }
      stmt.free();
      return orders;
    } catch (e) {
      return [];
    }
  });

  ipcMain.handle('bar:updateStatus', (_, id, status) => {
    const deny = deniedFor('bar:updateStatus');
    if (deny) return deny;
    const db = getDb();
    try {
      const stmt = db.prepare("UPDATE bar_orders SET status=?, updated_at=datetime('now','localtime') WHERE id=?");
      stmt.run([status, id]);
      stmt.free();

      // Ticket status is operational only — the pour already consumed stock
      // at bar:create via consumeForTicket; billing claims those movements.
      flushDbNow(); // status flips must survive a crash — not on the debounce
      emitChanged('service-changed', { scope: 'tickets' });
      if (status === 'ready') {
        try {
          const s = db.prepare('SELECT order_id, table_id FROM bar_orders WHERE id=?');
          s.bind([id]);
          const t = s.step() ? s.getAsObject() : null;
          s.free();
          let ownerId = null;
          if (t && t.order_id) {
            const os = db.prepare('SELECT user_id FROM orders WHERE id=?');
            os.bind([t.order_id]);
            const o = os.step() ? os.getAsObject() : null;
            os.free();
            ownerId = o ? o.user_id : null;
          }
          emitChanged('ticket-ready', { kind: 'BOT', id, ticket_number: 'BOT-' + id, order_id: t ? t.order_id : null, table_id: t ? t.table_id : null, user_id: ownerId });
        } catch (_) {}
      }
      return {
        success: true,
        lowCounterWarning: false,
        lowCounterItems: [],
      };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('bar:reprint', async (_, barId) => {
    const deny = deniedFor('bar:reprint');
    if (deny) return deny;
    const db = getDb();
    try {
      const barReprintCond = visCond(db, 'orders', 'o');
      const tStmt = db.prepare(`SELECT bo.*, o.order_type FROM bar_orders bo LEFT JOIN orders o ON bo.order_id = o.id WHERE bo.id=? ${barReprintCond === '1=1' ? '' : 'AND ' + barReprintCond}`);
      tStmt.bind([barId]);
      tStmt.step();
      const ticket = tStmt.getAsObject();
      tStmt.free();
      if (!ticket || !ticket.id) return { success: false, error: 'Bar order not found' };

      const items = [];
      const iStmt = db.prepare('SELECT * FROM bar_order_items WHERE bar_order_id=? ORDER BY id');
      iStmt.bind([barId]);
      while (iStmt.step()) items.push(iStmt.getAsObject());
      iStmt.free();

      const pr = await printTicket(db, {
        station: 'bar',
        ticketLabel: `BOT-${String(ticket.id).padStart(4, '0')}`,
        tableLabel: resolveTableLabel(db, ticket.table_id, ticket.order_type),
        items,
        createdAt: ticket.created_at,
        reprint: true,
      });
      if (!pr.printed) return { success: false, error: pr.skipped ? 'Bar ticket printing is disabled in Settings' : (pr.error || 'Print failed') };
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('bar:getPendingCount', () => {
    const db = getDb();
    const barCountCond = visCond(db, 'orders', 'o');
    const stmt = db.prepare(`SELECT COUNT(*) as count FROM bar_orders bo LEFT JOIN orders o ON bo.order_id = o.id WHERE bo.status IN ('new','preparing') ${barCountCond === '1=1' ? '' : 'AND ' + barCountCond}`);
    stmt.step();
    const r = stmt.getAsObject();
    stmt.free();
    return r?.count || 0;
  });

  ipcMain.handle('bar:getBartenders', () => {
    const db = getDb();
    const stmt = db.prepare("SELECT id, name FROM users WHERE role IN ('bar','manager','owner') AND is_active=1");
    const users = [];
    while (stmt.step()) {
      users.push(stmt.getAsObject());
    }
    stmt.free();
    return users;
  });
}

module.exports = { registerBarHandlers };
