// electron/ipc/orders.js
const { ipcMain } = require('electron');
const { liveTableLabelSql } = require('../utils/tableLabel');
const { getDb, saveDb, flushDbNow } = require('../../database/db');
const { visClause, hasLedger, hasColumn } = require('../utils/ledger');
const { releaseOrderPours, reconcileOrderPours } = require('../utils/pourConsume');
const { rateFlags } = require('../utils/rateFlags');
const { emitChanged } = require('../utils/events');
const { getActor } = require('../utils/session');
const { hasRevision, getOrderRevision, bumpOrderRevision } = require('../utils/orderRev');
const { IdempotencyService } = require('../../services/commercial/IdempotencyService');
const { CommercialDomainError } = require('../../services/commercial/domain-errors');

function registerOrdersHandlers() {
  ipcMain.handle('orders:create', (_, data) => {
    const db = getDb();
    const { table_id, user_id, items, notes, order_type, customer_name, customer_phone, delivery_address, idempotency_key } = data;
    const orderType = ['dine_in', 'takeaway', 'delivery'].includes(order_type) ? order_type : 'dine_in';
    try {
      // Retried create (network cut after commit) replays the stored result —
      // a waiter double-tap must never mint a second order on the table.
      let idemSvc = null;
      if (idempotency_key) {
        idemSvc = new IdempotencyService(db);
        try {
          const rep = idemSvc.replayOrReserve(idempotency_key, 'order', { table_id, order_type, items });
          if (rep.replay && rep.result) return { success: true, replayed: true, ...rep.result };
        } catch (ie) {
          if (ie instanceof CommercialDomainError || ie?.code) {
            return { success: false, error: ie.message, code: ie.code || null };
          }
          throw ie;
        }
      }
      // Validate foreign keys + carry the table's ledger onto the order.
      // pre-48 schemas have no ledger column — skip silently.
      const tableHasLedger = hasLedger(db, 'tables');
      const orderHasLedger = hasLedger(db, 'orders');
      let orderLedger = 0;
      if (table_id) {
        const tableStmt = db.prepare(tableHasLedger ? 'SELECT id, ledger FROM tables WHERE id=?' : 'SELECT id FROM tables WHERE id=?');
        tableStmt.bind([table_id]);
        tableStmt.step();
        const table = tableStmt.getAsObject();
        tableStmt.free();
        if (!table || !table.id) {
          return { success: false, error: 'Invalid table ID' };
        }
        orderLedger = Number(table.ledger) || 0;
      }

      if (user_id) {
        const userStmt = db.prepare('SELECT id FROM users WHERE id=?');
        userStmt.bind([user_id]);
        userStmt.step();
        const user = userStmt.getAsObject();
        userStmt.free();
        if (!user || !user.id) {
          return { success: false, error: 'Invalid user ID' };
        }
      }

      // Check if table already has an active order. The single-order guard
      // stays the default — only an explicit '+ New Order' intent
      // (allow_additional) may create a second independent order on an
      // occupied table. Accidental table opens remain protected.
      if (table_id && !data?.allow_additional) {
        const activeStmt = db.prepare(`
          SELECT id FROM orders
          WHERE table_id = ? AND status IN ('open', 'held', 'billed')
          ORDER BY created_at DESC LIMIT 1
        `);
        activeStmt.bind([table_id]);
        activeStmt.step();
        const activeOrder = activeStmt.getAsObject();
        activeStmt.free();
        if (activeOrder && activeOrder.id) {
          return { success: false, error: 'Table already has an active order. Please complete or cancel the existing order first.' };
        }
      }

      // Quick orders (takeaway/delivery) have no table. Reuse the latest
      // active quick order of the same type instead of erroring, so the
      // debounced cart sync stays idempotent.
      if (!table_id && orderType !== 'dine_in') {
        const quickStmt = db.prepare(`
          SELECT id FROM orders
          WHERE table_id IS NULL AND order_type = ? AND status IN ('open','billed')
          ORDER BY created_at DESC LIMIT 1
        `);
        quickStmt.bind([orderType]);
        quickStmt.step();
        const existing = quickStmt.getAsObject();
        quickStmt.free();
        if (existing && existing.id) {
          return { success: true, orderId: existing.id, existing: true, revision: getOrderRevision(db, existing.id) ?? 0 };
        }
      }

      // Shift attribution (v52) — the EOD carried block separates orders
      // started this shift from carried-in ones.
      let shiftId = null;
      try {
        const sh = db.prepare('SELECT id FROM shifts WHERE closing_time IS NULL ORDER BY opening_time DESC LIMIT 1');
        if (sh.step()) shiftId = sh.getAsObject().id;
        sh.free();
      } catch (_) { /* shifts table absent on minimal schemas */ }

      // items may be omitted (open an empty table) but a present non-array
      // payload is a malformed request — reject BEFORE any write.
      if (items !== undefined && items !== null && !Array.isArray(items)) {
        return { success: false, error: 'items must be an array' };
      }
      const itemList = Array.isArray(items) ? items : [];

      const hasShiftCol = hasColumn(db, 'orders', 'opened_shift_id');
      const hasServedByCol = hasColumn(db, 'orders', 'served_by');
      const hasWaiterCol = hasColumn(db, 'tables', 'current_waiter_id');
      const cols = `(table_id, user_id${hasServedByCol ? ', served_by' : ''}, status, order_type, customer_name, customer_phone, delivery_address, customer_id, notes${orderHasLedger ? ', ledger' : ''}${hasShiftCol ? ', opened_shift_id' : ''})`;

      // Resolve served_by: waiter actor > table assignee > validated waiter id.
      // Never silently credit a cashier/manager as the waiter.
      const resolveServedBy = () => {
        if (!hasServedByCol) return null;
        try {
          const { getActor } = require('../utils/session');
          const actor = getActor();
          if (actor?.role === 'waiter' && actor.id) return Number(actor.id);
        } catch (_) { /* session optional in scripts */ }
        if (table_id && hasWaiterCol) {
          const tw = db.prepare('SELECT current_waiter_id FROM tables WHERE id=?');
          tw.bind([table_id]);
          const row = tw.step() ? tw.getAsObject() : null;
          tw.free();
          if (row?.current_waiter_id) return Number(row.current_waiter_id);
        }
        const candidate = data?.served_by ? Number(data.served_by) : null;
        if (candidate) {
          const ws = db.prepare("SELECT id FROM users WHERE id=? AND role='waiter' AND is_active=1");
          ws.bind([candidate]);
          const ok = ws.step() ? ws.getAsObject() : null;
          ws.free();
          if (ok?.id) return Number(ok.id);
        }
        return null;
      };

      // Atomic — order row + items + table status commit together. A throw
      // mid-loop must never leave a ghost 'open' order blocking the table.
      db.run('BEGIN');
      db._inTx = true;
      let orderId;
      try {
        const served_by = resolveServedBy();
        const orderStmt = db.prepare(
          `INSERT INTO orders ${cols} VALUES (?, ?${hasServedByCol ? ', ?' : ''}, ?, ?, ?, ?, ?, ?, ?${orderHasLedger ? ', ?' : ''}${hasShiftCol ? ', ?' : ''})`
        );
        const binds = [table_id || null, user_id];
        if (hasServedByCol) binds.push(served_by);
        binds.push('open', orderType, customer_name || null, customer_phone || null, delivery_address || null, data?.customer_id || null, notes || '');
        if (orderHasLedger) binds.push(orderLedger);
        if (hasShiftCol) binds.push(shiftId);
        orderStmt.run(binds);
        orderId = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
        orderStmt.free();

        const oiFlags = hasColumn(db, 'order_items', 'price_overridden');
        const itemStmt = db.prepare(
          `INSERT INTO order_items (order_id, menu_item_id, item_name, quantity, unit_price, notes${oiFlags ? ', original_price, price_overridden' : ''}) VALUES (?, ?, ?, ?, ?, ?${oiFlags ? ', ?, ?' : ''})`
        );
        for (const item of itemList) {
          const binds = [orderId, item.menu_item_id, item.name, item.quantity, item.unit_price, item.notes || ''];
          if (oiFlags) { const rf = rateFlags(db, item); binds.push(rf.original, rf.flag); }
          itemStmt.run(binds);
        }
        itemStmt.free();

        // Update table status — never downgrade 'billing': an extra order on a
        // billed table must not flip the tile back to occupied-green.
        // Stamp current_waiter_id only when served_by is a real waiter.
        if (table_id) {
          if (hasWaiterCol && served_by) {
            const tableStmt = db.prepare("UPDATE tables SET status = CASE WHEN status='billing' THEN 'billing' ELSE 'occupied' END, current_waiter_id = COALESCE(current_waiter_id, ?) WHERE id=?");
            tableStmt.run([served_by, table_id]);
            tableStmt.free();
          } else {
            const tableStmt = db.prepare("UPDATE tables SET status = CASE WHEN status='billing' THEN 'billing' ELSE 'occupied' END WHERE id=?");
            tableStmt.run([table_id]);
            tableStmt.free();
          }
        }

        db.run('COMMIT');
        db._inTx = false;
      } catch (txErr) {
        try { db.run('ROLLBACK'); } catch (_) {}
        db._inTx = false;
        throw txErr;
      }

      saveDb();
      emitChanged('tables-changed');
      const out = { success: true, orderId, revision: 0 };
      if (idemSvc) {
        try { idemSvc.storeResult(idempotency_key, out); } catch (_) {}
      }
      return out;
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('orders:getById', (_, id) => {
    const db = getDb();
    const orderStmt = db.prepare(`
      SELECT o.*, ${liveTableLabelSql('t')} as table_number, t.floor_name, u.name as user_name
      FROM orders o
      LEFT JOIN tables t ON o.table_id = t.id
      LEFT JOIN users u ON o.user_id = u.id
      WHERE o.id=? ${visClause(db, 'orders', 'o')}
    `);
    orderStmt.bind([id]);
    orderStmt.step();
    const order = orderStmt.getAsObject();
    orderStmt.free();
    if (!order || !order.id) return null;
    const itemsStmt = db.prepare(`
      SELECT oi.*, mi.name as menu_item_name
      FROM order_items oi
      LEFT JOIN menu_items mi ON oi.menu_item_id = mi.id
      WHERE oi.order_id=?
    `);
    itemsStmt.bind([id]);
    const items = [];
    while (itemsStmt.step()) {
      items.push(itemsStmt.getAsObject());
    }
    itemsStmt.free();
    order.items = items;
    return order;
  });

  ipcMain.handle('orders:getActiveByTable', (_, tableId) => {
    const db = getDb();
    // Waiter scope: phones only reach tables assigned to them (mirrors the
    // tables:getAll scope — a waiter can't peek at another section's order).
    const scopeActor = getActor();
    if (scopeActor?.role === 'waiter' && hasColumn(db, 'tables', 'current_waiter_id')) {
      const ts = db.prepare('SELECT current_waiter_id, merged_into FROM tables WHERE id=?');
      ts.bind([tableId]);
      const trow = ts.step() ? ts.getAsObject() : null;
      ts.free();
      const owned = trow && (
        Number(trow.current_waiter_id) === Number(scopeActor.id) ||
        (trow.merged_into != null && (() => {
          const hs = db.prepare('SELECT current_waiter_id FROM tables WHERE id=?');
          hs.bind([trow.merged_into]);
          const h = hs.step() ? hs.getAsObject() : null;
          hs.free();
          return h && Number(h.current_waiter_id) === Number(scopeActor.id);
        })())
      );
      if (!owned) return null;
    }
    const orderStmt = db.prepare(`
      SELECT o.*, ${liveTableLabelSql('t')} as table_number
      FROM orders o
      LEFT JOIN tables t ON o.table_id = t.id
      WHERE o.table_id=?
        AND o.status IN ('open','held') ${visClause(db, 'orders', 'o')}
      ORDER BY o.created_at DESC LIMIT 1
    `);
    orderStmt.bind([tableId]);
    orderStmt.step();
    const order = orderStmt.getAsObject();
    orderStmt.free();
    if (!order || !order.id) return null;
    const itemsStmt = db.prepare(`
      SELECT oi.*, mi.name as menu_item_name, mi.price as current_price
      FROM order_items oi
      LEFT JOIN menu_items mi ON oi.menu_item_id = mi.id
      WHERE oi.order_id=?
    `);
    itemsStmt.bind([order.id]);
    const items = [];
    while (itemsStmt.step()) {
      items.push(itemsStmt.getAsObject());
    }
    itemsStmt.free();
    order.items = items;
    return order;
  });

  ipcMain.handle('orders:addItems', (_, orderId, items, idempotency_key = null) => {
    const db = getDb();
    try {
      // Retry-safe append: same key replays the stored outcome instead of
      // double-inserting the lines (lost-response retry from a phone).
      let addIdemSvc = null;
      if (idempotency_key) {
        addIdemSvc = new IdempotencyService(db);
        try {
          const rep = addIdemSvc.replayOrReserve(idempotency_key, 'order-addItems', { orderId, items });
          if (rep.replay && rep.result) return { success: true, replayed: true, ...rep.result };
        } catch (ie) {
          if (ie instanceof CommercialDomainError || ie?.code) {
            return { success: false, error: ie.message, code: ie.code || null };
          }
          throw ie;
        }
      }
      const oiFlags = hasColumn(db, 'order_items', 'price_overridden');
      // Inserts + bill resync commit together — on a billed order, a resync
      // failure must not leave orphan items against a stale bill.
      db.run('BEGIN');
      db._inTx = true;
      let resynced = null;
      try {
        const stmt = db.prepare(
          `INSERT INTO order_items (order_id, menu_item_id, item_name, quantity, unit_price, notes${oiFlags ? ', original_price, price_overridden' : ''}) VALUES (?, ?, ?, ?, ?, ?${oiFlags ? ', ?, ?' : ''})`
        );
        for (const item of items) {
          const binds = [orderId, item.menu_item_id, item.name, item.quantity, item.unit_price, item.notes || ''];
          if (oiFlags) { const rf = rateFlags(db, item); binds.push(rf.original, rf.flag); }
          stmt.run(binds);
        }
        stmt.free();
        const updateStmt = db.prepare("UPDATE orders SET updated_at=datetime('now','localtime') WHERE id=?");
        updateStmt.run([orderId]);
        updateStmt.free();
        bumpOrderRevision(db, orderId);
        // Items added to a billed order must land on the live bill too.
        const { BillingTransactionService } = require('../../services/commercial/BillingTransactionService');
        resynced = new BillingTransactionService(db).resyncBillFromOrderItems(orderId);
        db.run('COMMIT');
        db._inTx = false;
      } catch (txErr) {
        try { db.run('ROLLBACK'); } catch (_) {}
        db._inTx = false;
        throw txErr;
      }
      if (resynced) flushDbNow();
      saveDb();
      emitChanged('tables-changed'); // tile current_bill/item_count moved
      emitChanged('service-changed');
      const out = { success: true, revision: getOrderRevision(db, orderId) };
      if (addIdemSvc) {
        try { addIdemSvc.storeResult(idempotency_key, out); } catch (_) {}
      }
      return out;
    } catch (e) { return { success: false, error: e.message }; }
  });

  // replaceItems is an ABSOLUTE overwrite — the caller's cart becomes the
  // whole order. It must carry the revision the client last read so a stale
  // draft can never silently clobber items another writer added. expectedRev
  // is required whenever the schema has orders.revision (v60+).
  ipcMain.handle('orders:replaceItems', (_, orderId, items, expectedRev = null, served_by = null) => {
    const db = getDb();
    try {
      const orderStmt = db.prepare('SELECT table_id, status FROM orders WHERE id=?');
      orderStmt.bind([orderId]);
      orderStmt.step();
      const order = orderStmt.getAsObject();
      orderStmt.free();

      if (!order || !orderId) {
        return { success: false, error: 'Order not found' };
      }

      const hasRev = hasRevision(db);
      if (hasRev) {
        const current = getOrderRevision(db, orderId);
        if (expectedRev == null) {
          return { success: false, code: 'REVISION_REQUIRED', revision: current, error: 'Order revision is required' };
        }
        if (Number(expectedRev) !== current) {
          // Conflict BEFORE any delete — nothing was mutated.
          return {
            success: false,
            code: 'ORDER_REVISION_CONFLICT',
            revision: current,
            error: 'Order changed since your last read — please reload and retry'
          };
        }
      }

      // Atomic — DELETE+rebuild+status+table+pour reconcile commit together.
      // A mid-loop throw must never leave the order emptied.
      db.run('BEGIN');
      db._inTx = true; // nested _inTransaction (reconcileOrderPours) joins this tx
      try {
        const deleteStmt = db.prepare('DELETE FROM order_items WHERE order_id=?');
        deleteStmt.run([orderId]);
        deleteStmt.free();

        if (items.length > 0) {
          const oiFlags = hasColumn(db, 'order_items', 'price_overridden');
          const insertStmt = db.prepare(
            `INSERT INTO order_items (order_id, menu_item_id, item_name, quantity, unit_price, notes${oiFlags ? ', original_price, price_overridden' : ''}) VALUES (?, ?, ?, ?, ?, ?${oiFlags ? ', ?, ?' : ''})`
          );
          for (const item of items) {
            const binds = [
              orderId,
              item.menu_item_id,
              item.name,
              item.quantity,
              item.unit_price,
              item.notes || ''
            ];
            if (oiFlags) { const rf = rateFlags(db, item); binds.push(rf.original, rf.flag); }
            insertStmt.run(binds);
          }
          insertStmt.free();
        }

        const hasServedByCol = hasColumn(db, 'orders', 'served_by');
        let updateSql = `
          UPDATE orders
          SET status = CASE
                WHEN status IN ('held','billed','cancelled','paid','completed','settled','closed') THEN status
                ELSE 'open' END,
              ${hasRev ? 'revision = revision + 1,' : ''}
              updated_at = datetime('now','localtime')
        `;
        const updateParams = [orderId];
        
        if (hasServedByCol && served_by !== null) {
          updateSql += ', served_by = ?';
          updateParams.unshift(served_by);
        }
        
        updateSql += ' WHERE id = ?';
        
        const updateStmt = db.prepare(updateSql);
        updateStmt.run(updateParams);
        updateStmt.free();

        if (order.table_id) {
          // A billed order keeps the table on 'billing' — post-bill cart edits
          // must not downgrade the table back to 'occupied'.
          const tableStatus = order.status === 'billed'
            ? 'billing'
            : items.length > 0 ? 'occupied' : 'available';
          const tableStmt = db.prepare('UPDATE tables SET status=? WHERE id=?');
          tableStmt.run([tableStatus, order.table_id]);
          tableStmt.free();
        }

        // Billed order → the live bill must mirror the edited items (totals,
        // snapshots, stock claims). resyncBillFromOrderItems also reconciles
        // leftover unclaimed pours; without a live bill the plain reconcile
        // runs for sent-then-shrunk drafts (qty-down never leaks stock).
        let billResync = null;
        if (order.status !== 'cancelled') {
          const { BillingTransactionService } = require('../../services/commercial/BillingTransactionService');
          billResync = new BillingTransactionService(db).resyncBillFromOrderItems(orderId);
        }
        if (!billResync && !['billed', 'cancelled', 'paid'].includes(order.status)) {
          reconcileOrderPours(db, orderId);
        }

        db.run('COMMIT');
        db._inTx = false;
        if (billResync) flushDbNow(); // bill money/stock moved — disk now, not the debounce
      } catch (txErr) {
        try { db.run('ROLLBACK'); } catch (_) {}
        db._inTx = false;
        throw txErr;
      }

      saveDb();
      emitChanged('tables-changed');
      emitChanged('service-changed');
      return { success: true, revision: getOrderRevision(db, orderId) };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('orders:updateItem', (_, itemId, data) => {
    const db = getDb();
    try {
      // unit_price is optional — only updated when a valid number is passed,
      // so existing callers (quantity/notes edits) are unaffected.
      const hasPrice = data.unit_price !== undefined && data.unit_price !== null
        && Number.isFinite(Number(data.unit_price)) && Number(data.unit_price) >= 0;
      const oiFlags = hasColumn(db, 'order_items', 'price_overridden');
      const stmt = hasPrice
        ? db.prepare(`UPDATE order_items SET quantity=?, notes=?, unit_price=?${oiFlags ? ', original_price=?, price_overridden=?' : ''} WHERE id=?`)
        : db.prepare('UPDATE order_items SET quantity=?, notes=? WHERE id=?');
      const owner = db.prepare('SELECT order_id, menu_item_id FROM order_items WHERE id=?');
      owner.bind([itemId]);
      const ownerRow = owner.step() ? owner.getAsObject() : null;
      owner.free();
      // Update + resync/reconcile commit together — a billed-order resync
      // failure must not leave the item change committed against a stale bill.
      let resynced = null;
      db.run('BEGIN');
      db._inTx = true;
      try {
        if (hasPrice) {
          // Price write → restamp the override flag from the live menu/tier list.
          const binds = [data.quantity, data.notes || '', Number(data.unit_price)];
          if (oiFlags) {
            const rf = rateFlags(db, { menu_item_id: ownerRow?.menu_item_id, unit_price: data.unit_price, original_price: data.original_price });
            binds.push(rf.original, rf.flag);
          }
          binds.push(itemId);
          stmt.run(binds);
        } else {
          stmt.run([data.quantity, data.notes || '', itemId]);
        }
        stmt.free();
        // Qty lowered below the poured amount → release the overshoot. On a
        // billed order the resync owns stock + bill totals atomically.
        if (ownerRow) {
          const { BillingTransactionService } = require('../../services/commercial/BillingTransactionService');
          resynced = new BillingTransactionService(db).resyncBillFromOrderItems(ownerRow.order_id);
          if (!resynced) reconcileOrderPours(db, ownerRow.order_id);
          bumpOrderRevision(db, ownerRow.order_id);
        }
        db.run('COMMIT');
        db._inTx = false;
      } catch (txErr) {
        try { db.run('ROLLBACK'); } catch (_) {}
        db._inTx = false;
        throw txErr;
      }
      if (resynced) flushDbNow(); else saveDb();
      emitChanged('tables-changed');
      emitChanged('service-changed');
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('orders:removeItem', (_, itemId) => {
    const db = getDb();
    try {
      const owner = db.prepare('SELECT order_id FROM order_items WHERE id=?');
      owner.bind([itemId]);
      const ownerRow = owner.step() ? owner.getAsObject() : null;
      owner.free();
      // Delete + resync/reconcile commit together — a billed-order resync
      // failure must not leave the line gone while the bill keeps charging it.
      let resynced = null;
      db.run('BEGIN');
      db._inTx = true;
      try {
        const stmt = db.prepare('DELETE FROM order_items WHERE id=?');
        stmt.run([itemId]);
        stmt.free();
        // Removed line's pours return to stock — never consumed-without-sale.
        // On a billed order the resync also drops the bill_items snapshot and
        // recomputes bill totals in the same tx.
        if (ownerRow) {
          const { BillingTransactionService } = require('../../services/commercial/BillingTransactionService');
          resynced = new BillingTransactionService(db).resyncBillFromOrderItems(ownerRow.order_id);
          if (!resynced) reconcileOrderPours(db, ownerRow.order_id);
          bumpOrderRevision(db, ownerRow.order_id);
        }
        db.run('COMMIT');
        db._inTx = false;
      } catch (txErr) {
        try { db.run('ROLLBACK'); } catch (_) {}
        db._inTx = false;
        throw txErr;
      }
      if (resynced) flushDbNow(); else saveDb();
      emitChanged('tables-changed');
      emitChanged('service-changed');
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('orders:hold', (_, orderId) => {
    const db = getDb();
    try {
      const stmt = db.prepare("UPDATE orders SET status='held', updated_at=datetime('now','localtime') WHERE id=?");
      stmt.run([orderId]);
      stmt.free();
      bumpOrderRevision(db, orderId);
      saveDb();
      emitChanged('tables-changed');
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Reverse of hold — only flips held → open. Merge uses it so a held host
  // order wakes up live after all member items pour in.
  ipcMain.handle('orders:unhold', (_, orderId) => {
    const db = getDb();
    try {
      const stmt = db.prepare("UPDATE orders SET status='open', updated_at=datetime('now','localtime') WHERE id=? AND status='held'");
      stmt.run([orderId]);
      stmt.free();
      bumpOrderRevision(db, orderId);
      saveDb();
      emitChanged('tables-changed');
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('orders:cancel', (_, orderId) => {
    const db = getDb();
    try {
      const orderStmt = db.prepare('SELECT id, table_id, status FROM orders WHERE id=?');
      orderStmt.bind([orderId]);
      orderStmt.step();
      const order = orderStmt.getAsObject();
      orderStmt.free();
      if (!order || !order.id) return { success: false, error: 'Order not found' };

      // Never order-cancel a billed order — the order would exit every
      // active-order join (table turns 'available'/green) while its unpaid,
      // non-voided bill stays on record. Void via billing:cancelBill first.
      if (order.status === 'billed') {
        return { success: false, error: 'Order has a live bill — void the bill first' };
      }
      const liveBillStmt = db.prepare('SELECT id FROM bills WHERE order_id=? AND COALESCE(is_voided,0)=0 LIMIT 1');
      liveBillStmt.bind([orderId]);
      const hasLiveBill = liveBillStmt.step();
      liveBillStmt.free();
      if (hasLiveBill) {
        return { success: false, error: 'Order has a live bill — void the bill first' };
      }
      // Release pours — send-time OUT movements on this order are reversed
      // so a voided send never reads as consumption-without-sale. Movements
      // already claimed by a bill are untouched (billed orders can't reach
      // here anyway, guarded above).
      releaseOrderPours(db, orderId);

      const cancelHasFlag = hasColumn(db, 'orders', 'bill_requested_at');
      const updateStmt = db.prepare(`UPDATE orders SET status='cancelled', updated_at=datetime('now','localtime')${cancelHasFlag ? ', bill_requested_at=NULL' : ''} WHERE id=?`);
      updateStmt.run([orderId]);
      updateStmt.free();
      bumpOrderRevision(db, orderId);
      if (order?.table_id) {
        const anotherStmt = db.prepare("SELECT id FROM orders WHERE table_id=? AND status IN ('open','held','billed') AND id!=?");
        anotherStmt.bind([order.table_id, orderId]);
        anotherStmt.step();
        const another = anotherStmt.getAsObject();
        anotherStmt.free();
        if (!another || !another.id) {
          const tableStmt = db.prepare("UPDATE tables SET status='available' WHERE id=?");
          tableStmt.run([order.table_id]);
          tableStmt.free();
          // Host freed — merged members free with it.
          const rel = db.prepare("UPDATE tables SET merged_into=NULL, status='available' WHERE merged_into=?");
          rel.run([order.table_id]);
          rel.free();
        }
      }
      flushDbNow(); // pour release is a stock commit — disk now, not on the debounce
      emitChanged('tables-changed');
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Move an open order to a different table — frees source, occupies target
  ipcMain.handle('orders:transfer', (_, orderId, newTableId) => {
    const db = getDb();
    try {
      const orderLedgerCol = hasLedger(db, 'orders');
      const orderStmt = db.prepare(`SELECT id, table_id, status ${orderLedgerCol ? ', ledger' : ''} FROM orders WHERE id=?`);
      orderStmt.bind([orderId]);
      orderStmt.step();
      const order = orderStmt.getAsObject();
      orderStmt.free();
      if (!order || !order.id) return { success: false, error: 'Order not found' };

      const tHasLedger = hasLedger(db, 'tables');
      const tStmt = db.prepare(`SELECT id, status ${tHasLedger ? ', ledger' : ''} FROM tables WHERE id=?`);
      tStmt.bind([newTableId]);
      tStmt.step();
      const target = tStmt.getAsObject();
      tStmt.free();
      if (!target || !target.id) return { success: false, error: 'Target table not found' };
      if (target.status !== 'available') return { success: false, error: 'Target table is not available' };

      // Cross-ledger transfer refused — the order's register was stamped at
      // creation; moving it would corrupt which ledger the bill lands in.
      if (orderLedgerCol && tHasLedger) {
        const orderLedger = Number(order.ledger) || 0;
        if ((Number(target.ledger) || 0) !== orderLedger) {
          return { success: false, error: 'Cannot transfer across registers' };
        }
      }

      const upd = db.prepare("UPDATE orders SET table_id=?, updated_at=datetime('now','localtime') WHERE id=?");
      upd.run([newTableId, orderId]);
      upd.free();
      bumpOrderRevision(db, orderId);

      if (order.table_id) {
        // Free the source only when this was its last active order — a
        // multi-bill table stays occupied by whatever still lives there.
        const rem = db.prepare("SELECT id FROM orders WHERE table_id=? AND status IN ('open','held','billed')");
        rem.bind([order.table_id]);
        rem.step();
        const remaining = rem.getAsObject();
        rem.free();
        if (!remaining || !remaining.id) {
          const free = db.prepare("UPDATE tables SET status='available' WHERE id=?");
          free.run([order.table_id]);
          free.free();
        }
        // Source was a merge host — the group follows the order to the new table.
        const rehome = db.prepare('UPDATE tables SET merged_into=? WHERE merged_into=?');
        rehome.run([newTableId, order.table_id]);
        rehome.free();
      }
      const occ = db.prepare("UPDATE tables SET status=? WHERE id=?");
      occ.run([order.status === 'billed' ? 'billing' : 'occupied', newTableId]);
      occ.free();

      saveDb();
      emitChanged('tables-changed');
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Shift a WHOLE table — every active order (open/held/billed) moves to the
  // target in one go, so a multi-bill party never gets split across tables.
  ipcMain.handle('orders:transferAll', (_, fromTableId, newTableId) => {
    const db = getDb();
    try {
      const tHasLedger = hasLedger(db, 'tables');
      const orderLedgerCol = hasLedger(db, 'orders');
      const tStmt = db.prepare(`SELECT id, status ${tHasLedger ? ', ledger' : ''} FROM tables WHERE id=?`);
      tStmt.bind([newTableId]);
      tStmt.step();
      const target = tStmt.getAsObject();
      tStmt.free();
      if (!target || !target.id) return { success: false, error: 'Target table not found' };
      if (target.status !== 'available') return { success: false, error: 'Target table is not available' };

      const list = db.prepare(`SELECT id, status ${orderLedgerCol ? ', ledger' : ''} FROM orders WHERE table_id=? AND status IN ('open','held','billed')`);
      list.bind([fromTableId]);
      const orders = [];
      while (list.step()) orders.push(list.getAsObject());
      list.free();
      if (!orders.length) return { success: false, error: 'No active orders on source table' };

      // Same cross-ledger refusal as single-order transfer — never move a
      // bill into a different register's table.
      if (orderLedgerCol && tHasLedger) {
        const targetLedger = Number(target.ledger) || 0;
        if (orders.some(o => (Number(o.ledger) || 0) !== targetLedger)) {
          return { success: false, error: 'Cannot transfer across registers' };
        }
      }

      const upd = db.prepare("UPDATE orders SET table_id=?, updated_at=datetime('now','localtime') WHERE id=?");
      for (const o of orders) upd.run([newTableId, o.id]);
      upd.free();
      for (const o of orders) bumpOrderRevision(db, o.id);

      const free = db.prepare("UPDATE tables SET status='available' WHERE id=?");
      free.run([fromTableId]);
      free.free();

      // Merge host moved — linked members follow the whole party over.
      const rehome = db.prepare('UPDATE tables SET merged_into=? WHERE merged_into=?');
      rehome.run([newTableId, fromTableId]);
      rehome.free();

      const anyBilled = orders.some(o => o.status === 'billed');
      const occ = db.prepare('UPDATE tables SET status=? WHERE id=?');
      occ.run([anyBilled ? 'billing' : 'occupied', newTableId]);
      occ.free();

      saveDb();
      emitChanged('tables-changed');
      return { success: true, moved: orders.length };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Latest active quick order (takeaway/delivery) — table-less orders
  ipcMain.handle('orders:getActiveQuickBill', (_, orderType) => {
    const db = getDb();
    if (!['takeaway', 'delivery'].includes(orderType)) return null;
    const orderStmt = db.prepare(`
      SELECT o.* FROM orders o
      WHERE o.table_id IS NULL
        AND o.order_type = ?
        AND o.status IN ('open','billed')
      ORDER BY o.created_at DESC LIMIT 1
    `);
    orderStmt.bind([orderType]);
    orderStmt.step();
    const order = orderStmt.getAsObject();
    orderStmt.free();
    if (!order || !order.id) return null;
    const itemsStmt = db.prepare(`
      SELECT oi.*, mi.name as menu_item_name, mi.price as current_price
      FROM order_items oi
      LEFT JOIN menu_items mi ON oi.menu_item_id = mi.id
      WHERE oi.order_id=?
    `);
    itemsStmt.bind([order.id]);
    const items = [];
    while (itemsStmt.step()) {
      items.push(itemsStmt.getAsObject());
    }
    itemsStmt.free();
    order.items = items;
    return order;
  });

  // Update customer/delivery details on an order (used by + Add Customer)
  ipcMain.handle('orders:updateCustomer', (_, orderId, data) => {
    const db = getDb();
    try {
      const stmt = db.prepare(`
        UPDATE orders
        SET customer_name = ?, customer_phone = ?, delivery_address = ?, customer_id = ?,
            updated_at = datetime('now','localtime')
        WHERE id = ?
      `);
      stmt.run([
        data?.customer_name || null,
        data?.customer_phone || null,
        data?.delivery_address || null,
        data?.customer_id || null,
        orderId
      ]);
      stmt.free();
      bumpOrderRevision(db, orderId);
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // All active orders on a table (open/held/billed) with their bill and
  // derived payment state — powers the multi-bill/order picker. Each row is
  // independent; the caller chooses which to open. Returns [] when none.
  ipcMain.handle('orders:getTableOrders', (_, tableId) => {
    const db = getDb();
    try {
      const billReqCol = hasColumn(db, 'orders', 'bill_requested_at') ? ', o.bill_requested_at' : ', NULL as bill_requested_at';
      const stmt = db.prepare(`
        SELECT o.id as order_id, o.status as order_status, o.order_type,
          o.customer_name, o.created_at${billReqCol},
          b.id as bill_id, b.bill_number, b.grand_total, b.paid_at,
          b.payment_method, b.khata_status, b.is_voided,
          COALESCE((SELECT SUM(p.amount) FROM payments p
                    WHERE p.bill_id = b.id AND p.status = 'completed'), 0) as paid_amount,
          (SELECT COALESCE(SUM(oi.quantity * oi.unit_price), 0)
             FROM order_items oi WHERE oi.order_id = o.id) as order_total
        FROM orders o
        LEFT JOIN bills b ON b.order_id = o.id AND b.is_voided = 0
        WHERE o.table_id = ?
          AND o.status IN ('open','held','billed') ${visClause(db, 'orders', 'o')}
        ORDER BY o.created_at DESC
      `);
      stmt.bind([tableId]);
      const orders = [];
      while (stmt.step()) {
        const row = stmt.getAsObject();
        if (row.bill_id) {
          const paid = Number(row.paid_amount || 0);
          const total = Number(row.grand_total || 0);
          row.remaining = Math.max(0, total - paid);
          row.payment_state = paid >= total - 0.001 ? 'paid' : paid > 0 ? 'partially_paid' : 'unpaid';
        } else {
          row.remaining = null;
          row.payment_state = null;
        }
        orders.push(row);
      }
      stmt.free();
      return orders;
    } catch (e) {
      return [];
    }
  });

  ipcMain.handle('orders:getHeld', () => {
    const db = getDb();
    const stmt = db.prepare(`
      SELECT o.*, ${liveTableLabelSql('t')} as table_number,
        (SELECT SUM(oi.quantity * oi.unit_price) FROM order_items oi WHERE oi.order_id=o.id) as total
      FROM orders o
      LEFT JOIN tables t ON o.table_id=t.id
      WHERE o.status='held' ${visClause(db, 'orders', 'o')}
      ORDER BY o.updated_at DESC
    `);
    const orders = [];
    while (stmt.step()) {
      orders.push(stmt.getAsObject());
    }
    stmt.free();
    return orders;
  });

  // Waiter "ask for bill" flag (v62 column). Advisory only — it never moves
  // money or stock; the cashier still generates the real bill on the host.
  // A second call clears the flag (toggle), and billing/cancel clear it too.
  ipcMain.handle('orders:requestBill', (_, orderId) => {
    const db = getDb();
    try {
      if (!hasColumn(db, 'orders', 'bill_requested_at')) {
        return { success: false, error: 'Not supported on this schema' };
      }
      const stmt = db.prepare("SELECT id, status, bill_requested_at FROM orders WHERE id=?");
      stmt.bind([orderId]);
      stmt.step();
      const order = stmt.getAsObject();
      stmt.free();
      if (!order || !order.id) return { success: false, error: 'Order not found' };
      if (!['open', 'held'].includes(order.status)) {
        return { success: false, error: `Order is ${order.status} — bill request not applicable` };
      }
      const turnOn = !order.bill_requested_at;
      const upd = db.prepare("UPDATE orders SET bill_requested_at = ?, updated_at=datetime('now','localtime') WHERE id=?");
      upd.run([turnOn ? new Date().toISOString() : null, orderId]);
      upd.free();
      bumpOrderRevision(db, orderId);
      saveDb();
      emitChanged('tables-changed');
      return { success: true, requested: turnOn, bill_requested_at: turnOn ? new Date().toISOString() : null };
    } catch (e) { return { success: false, error: e.message }; }
  });
}

module.exports = { registerOrdersHandlers };
