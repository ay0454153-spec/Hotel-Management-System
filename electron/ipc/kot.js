// electron/ipc/kot.js
const { ipcMain } = require('electron');
const { getDb, saveDb, flushDbNow } = require('../../database/db');
const { printTicket, resolveTableLabel } = require('../utils/ticketPrint');
const { liveTableLabelSql } = require('../utils/tableLabel');
const { visCond, hasLedger, hasColumn } = require('../utils/ledger');
const { emitChanged } = require('../utils/events');
const { consumeForTicket, clampSendToOrder } = require('../utils/pourConsume');
const { rateFlags } = require('../utils/rateFlags');
const { waiterOrderDenied, waiterScopeSql } = require('../utils/waiterScope');
const { bumpOrderRevision } = require('../utils/orderRev');
const { IdempotencyService } = require('../../services/commercial/IdempotencyService');
const { CommercialDomainError } = require('../../services/commercial/domain-errors');
const { deniedFor } = require('../utils/guard');

function registerKotHandlers() {
  ipcMain.handle('kot:create', async (_, data) => {
    const deny = deniedFor('kot:create');
    if (deny) return deny;
    const db = getDb();
    const { order_id, table_id, idempotency_key } = data;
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

      // Multiple KOTs per order are allowed — each "Send" from POS creates a
      // new ticket containing only the newly added items (delta tracking is
      // done client-side). The send IS the physical pour: stock deducts here,
      // tagged reference_type='order'; billing claims the movements later.
      //
      // Phase 0: ticket+items+pour+idempotency run in ONE transaction, so a
      // mid-loop failure can't leave a pour with no ticket. A retry of the
      // same idempotency_key replays the stored result — never a duplicate
      // ticket or a second pour.
      const idem = new IdempotencyService(db);
      let kotId = null;
      let ticketNumber = null;
      let clamped = []; // surfaced on the response — must outlive the tx block

      db.run('BEGIN');
      db._inTx = true; // nested service _inTransaction calls join this tx
      try {
        if (idempotency_key) {
          const rep = idem.replayOrReserve(idempotency_key, 'kot', { order_id, table_id, items });
          if (rep.replay && rep.result) {
            db.run('COMMIT');
            db._inTx = false;
            return { success: true, replayed: true, ...rep.result };
          }
        }

        // Server-side sent-quantity authority: clamp each line to the
        // unsent remainder (order_items − Σ kot_items − Σ bar_order_items).
        // A stale renderer delta (another device sent first) silently trims
        // to zero instead of dead-ending the whole send.
        if (order_id) {
          const c = clampSendToOrder(db, order_id, items, 'kot');
          items = c.items;
          clamped = c.clamped;
        }
        if (!items.length) {
          // Everything was already sent elsewhere — nothing to print/pour,
          // but this IS the correct final state so the client marks sent.
          if (idempotency_key) idem.storeResult(idempotency_key, { kotId: null, skippedAll: true });
          db.run('COMMIT');
          db._inTx = false;
          return { success: true, skippedAll: true, clamped };
        }

        // Generate ticket number
        const lastStmt = db.prepare("SELECT ticket_number FROM kot_tickets ORDER BY id DESC LIMIT 1");
        lastStmt.step();
        const last = lastStmt.getAsObject();
        lastStmt.free();
        let num = 1;
        if (last && last.ticket_number) {
          const cleanNum = last.ticket_number.replace('KOT-', '');
          num = (parseInt(cleanNum) || 0) + 1;
        }
        ticketNumber = `KOT-${String(num).padStart(4, '0')}`;

        const kotStmt = db.prepare(
          'INSERT INTO kot_tickets (order_id, table_id, ticket_number, status) VALUES (?, ?, ?, ?)'
        );
        kotStmt.run([order_id, table_id, ticketNumber, 'new']);
        kotId = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
        kotStmt.free();

        const kiNotes = hasColumn(db, 'kot_items', 'notes');
        const itemStmt = db.prepare(
          `INSERT INTO kot_items (kot_id, menu_item_id, item_name, quantity, unit_price, original_price, price_overridden${kiNotes ? ', notes' : ''}) VALUES (?, ?, ?, ?, ?, ?, ?${kiNotes ? ', ?' : ''})`
        );
        for (const item of items) {
          const rf = rateFlags(db, item);
          const binds = [kotId, item.menu_item_id, item.name, item.quantity, item.unit_price ?? null, rf.original, rf.flag];
          if (kiNotes) binds.push(String(item.notes || '').slice(0, 120));
          itemStmt.run(binds);
        }
        itemStmt.free();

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
          idem.storeResult(idempotency_key, { kotId, ticketNumber });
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

      // Route the ticket to the kitchen printer when enabled. Print failure
      // must NOT fail the ticket — it lives on ServiceBoard regardless.
      const res = { success: true, kotId, ticketNumber, clamped };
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
          station: 'kitchen',
          ticketLabel: ticketNumber,
          tableLabel: resolveTableLabel(db, table_id, orderType),
          items,
        });
        if (!pr.printed && !pr.skipped) res.printWarning = `KOT ${ticketNumber} did not print: ${pr.error}`;
        else if (pr.error) res.printWarning = `KOT ${ticketNumber}: ${pr.error}`;
      } catch (pe) {
        res.printWarning = `KOT ${ticketNumber} did not print: ${pe.message}`;
      }
      return res;
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('kot:getAll', (_, statusFilter, dateFilter) => {
    const db = getDb();
    let query = `
      SELECT k.*,
        ${liveTableLabelSql('t')} as table_number,
        t.floor_name,
        o.order_type,
        o.user_id as order_user_id,
        u.name as created_by_name,
        (SELECT COUNT(*) FROM kot_items ki
         WHERE ki.kot_id = k.id) as item_count
      FROM kot_tickets k
      LEFT JOIN tables t ON k.table_id = t.id
      LEFT JOIN orders o ON k.order_id = o.id
      LEFT JOIN users u ON o.user_id = u.id
    `;
    const params = [];
    const conditions = [];

    // Alt-register tickets never surface while the register is hidden —
    // a KOT would reveal the private sale. No-op on pre-48 schemas.
    const kotCond = visCond(db, 'orders', 'o');
    if (kotCond !== '1=1') conditions.push(kotCond);

    if (statusFilter && statusFilter !== 'all') {
      conditions.push('k.status = ?');
      params.push(statusFilter);
    } else {
      conditions.push("k.status != 'delivered'");
    }

    if (dateFilter === 'today') {
      conditions.push(
        "date(k.created_at) = date('now','localtime')"
      );
    } else if (dateFilter && dateFilter !== 'all') {
      conditions.push('date(k.created_at) = date(?)');
      params.push(dateFilter);
    }

    if (conditions.length > 0) {
      query += ' WHERE ' + conditions.join(' AND ');
    }
    query += ' ORDER BY k.created_at DESC, k.id DESC';

    const stmt = db.prepare(query);
    stmt.bind(params);
    const tickets = [];
    while (stmt.step()) {
      const t = stmt.getAsObject();
      const itemsStmt = db.prepare('SELECT * FROM kot_items WHERE kot_id=? ORDER BY id');
      itemsStmt.bind([t.id]);
      const items = [];
      while (itemsStmt.step()) {
        items.push(itemsStmt.getAsObject());
      }
      itemsStmt.free();
      tickets.push({ ...t, items });
    }
    stmt.free();
    return tickets;
  });

  // History read — every ticket in a date range, all statuses. ServiceBoard
  // merges these next to bills so a sent-but-never-billed order is searchable.
  ipcMain.handle('kot:getHistory', (_, range) => {
    const db = getDb();
    try {
      const rf = (range && typeof range === 'object') ? range : {};
      const single = (typeof range === 'string' && range) ? range : null;
      // Local date — toISOString() is UTC, wrong 00:00–05:30 IST.
      const from = rf.from || single || new Date().toLocaleDateString('en-CA');
      const to = rf.to || single || from;

      // Mobile waiter per-order lookups pass order_id — scoped fetch instead
      // of the whole history (sent-map + ticket list on every render).
      if (rf.order_id && waiterOrderDenied(db, rf.order_id)) return []; // not their section
      const conditions = rf.order_id
        ? ['k.order_id = ?']
        : ['date(k.created_at) BETWEEN date(?) AND date(?)'];
      const params = rf.order_id ? [Number(rf.order_id)] : [from, to];
      // Alt-register tickets stay hidden while the register is hidden.
      const cond = visCond(db, 'orders', 'o');
      if (cond !== '1=1') conditions.push(cond);
      // Waiter scope — date-range history stays inside their section.
      const scope = waiterScopeSql(db, 'o');
      if (scope.sql) { conditions.push(scope.sql.replace(/^\s*AND\s*/, '')); params.push(...scope.params); }

      const stmt = db.prepare(`
        SELECT k.id, k.order_id, k.ticket_number, k.status, k.created_at,
          ${liveTableLabelSql('t')} as table_number, t.floor_name,
          o.order_type,
          (SELECT b.bill_number FROM bills b
            WHERE b.order_id = k.order_id ORDER BY b.id DESC LIMIT 1) as linked_bill_number,
          (SELECT b.id FROM bills b
            WHERE b.order_id = k.order_id ORDER BY b.id DESC LIMIT 1) as linked_bill_id,
          (SELECT b.is_voided FROM bills b
            WHERE b.order_id = k.order_id ORDER BY b.id DESC LIMIT 1) as linked_bill_voided
        FROM kot_tickets k
        LEFT JOIN tables t ON k.table_id = t.id
        LEFT JOIN orders o ON k.order_id = o.id
        WHERE ${conditions.join(' AND ')}
        ORDER BY k.created_at DESC
      `);
      stmt.bind(params);
      const tickets = [];
      while (stmt.step()) {
        const t = stmt.getAsObject();
        const itemsStmt = db.prepare('SELECT * FROM kot_items WHERE kot_id=? ORDER BY id');
        itemsStmt.bind([t.id]);
        const items = [];
        while (itemsStmt.step()) items.push(itemsStmt.getAsObject());
        itemsStmt.free();
        tickets.push({ ...t, items });
      }
      stmt.free();
      return tickets;
    } catch (e) {
      return [];
    }
  });

  ipcMain.handle('kot:updateStatus', (_, id, status) => {
    const deny = deniedFor('kot:updateStatus');
    if (deny) return deny;
    const db = getDb();
    try {
      const stmt = db.prepare("UPDATE kot_tickets SET status=?, updated_at=datetime('now','localtime') WHERE id=?");
      stmt.run([status, id]);
      stmt.free();
      if (status === 'delivered') {
        const itemsStmt = db.prepare("UPDATE kot_items SET status='done' WHERE kot_id=?");
        itemsStmt.run([id]);
        itemsStmt.free();
        // Status is operational only — stock already consumed at kot:create
      // via consumeForTicket; billing claims those movements later.
      }
      flushDbNow(); // status flips must survive a crash — not on the debounce
      emitChanged('service-changed', { scope: 'tickets' });
      if (status === 'ready') {
        // Targeted ping so the owning waiter's phone buzzes — scoped
        // service-changed alone can't name the waiter.
        try {
          const s = db.prepare('SELECT order_id, table_id, ticket_number FROM kot_tickets WHERE id=?');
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
          emitChanged('ticket-ready', { kind: 'KOT', id, ticket_number: t ? t.ticket_number : null, order_id: t ? t.order_id : null, table_id: t ? t.table_id : null, user_id: ownerId });
        } catch (_) {}
      }
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('kot:reprint', async (_, kotId) => {
    const deny = deniedFor('kot:reprint');
    if (deny) return deny;
    const db = getDb();
    try {
      const kotReprintCond = visCond(db, 'orders', 'o');
      const tStmt = db.prepare(`SELECT k.*, o.order_type FROM kot_tickets k LEFT JOIN orders o ON k.order_id = o.id WHERE k.id=? ${kotReprintCond === '1=1' ? '' : 'AND ' + kotReprintCond}`);
      tStmt.bind([kotId]);
      tStmt.step();
      const ticket = tStmt.getAsObject();
      tStmt.free();
      if (!ticket || !ticket.id) return { success: false, error: 'Ticket not found' };

      const items = [];
      const iStmt = db.prepare('SELECT * FROM kot_items WHERE kot_id=? ORDER BY id');
      iStmt.bind([kotId]);
      while (iStmt.step()) items.push(iStmt.getAsObject());
      iStmt.free();

      const pr = await printTicket(db, {
        station: 'kitchen',
        ticketLabel: ticket.ticket_number,
        tableLabel: resolveTableLabel(db, ticket.table_id, ticket.order_type),
        items,
        createdAt: ticket.created_at,
        reprint: true,
      });
      if (!pr.printed) return { success: false, error: pr.skipped ? 'Kitchen ticket printing is disabled in Settings' : (pr.error || 'Print failed') };
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('kot:getPendingCount', () => {
    const db = getDb();
    const stmt = db.prepare(`SELECT COUNT(*) as count FROM kot_tickets k LEFT JOIN orders o ON k.order_id = o.id WHERE k.status IN ('new','preparing') ${visCond(db, 'orders', 'o') === '1=1' ? '' : 'AND ' + visCond(db, 'orders', 'o')}`);
    stmt.step();
    const r = stmt.getAsObject();
    stmt.free();
    return r?.count || 0;
  });
}

module.exports = { registerKotHandlers };
module.exports = { registerKotHandlers };
