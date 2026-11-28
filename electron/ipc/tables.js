// electron/ipc/tables.js
const { ipcMain } = require('electron');
const { getDb, saveDb, flushDbNow } = require('../../database/db');
const { visClause, hasLedger, hasColumn } = require('../utils/ledger');
const { pinThrottleCheck, pinThrottleFail, pinThrottleReset, findOwnerByPin, requireOwnerPin, requireTxnPin } = require('../utils/pinGuard');
const { writeAudit } = require('../utils/audit');
const { emitChanged } = require('../utils/events');
const { getActor } = require('../utils/session');
const { waiterTableDenied } = require('../utils/waiterScope');
const { deniedFor } = require('../utils/guard');

function registerTablesHandlers() {
  ipcMain.handle('tables:getAll', () => {
    const db = getDb();
    // Waiter ask-for-bill flag (v62+): lit when ANY live order on the table
    // has bill_requested_at set. Pre-v62 schemas just get 0.
    const billReqExpr = hasColumn(db, 'orders', 'bill_requested_at')
      ? `COALESCE((SELECT MAX(br.bill_requested_at IS NOT NULL) FROM orders br
           WHERE br.table_id = t.id AND br.status IN ('open','held')), 0)`
      : '0';
    const hasWaiterCol = hasColumn(db, 'tables', 'current_waiter_id');
    // Waiter actors see ONLY their section — own tables plus members merged
    // into them. Same code path serves the desktop app and the LAN PWA.
    const scopeActor = getActor();
    const scopeParams = [];
    const waiterScope = (scopeActor?.role === 'waiter' && hasWaiterCol)
      ? ' AND (t.current_waiter_id = ? OR t.merged_into IN (SELECT id FROM tables WHERE current_waiter_id = ?))'
      : '';
    if (waiterScope) { scopeParams.push(scopeActor.id, scopeActor.id); }
    // t.* already carries current_waiter_id when the column exists — only join name.
    const waiterSelect = hasWaiterCol ? 'w.name as waiter_name,' : 'NULL as waiter_name,';
    const waiterJoin = hasWaiterCol ? 'LEFT JOIN users w ON w.id = t.current_waiter_id' : '';
    const stmt = db.prepare(`
      SELECT t.*,
        ${waiterSelect}
        o.id as active_order_id,
        o.status as order_status,
        o.created_at as order_created_at,
        ${billReqExpr} as bill_requested,
        -- Multi-bill: tile totals span EVERY live order on the table, not
        -- just the joined (priority) one.
        (SELECT COALESCE(SUM(oi.quantity * oi.unit_price), 0)
         FROM order_items oi
         JOIN orders oi_o ON oi_o.id = oi.order_id
         WHERE oi_o.table_id = t.id
           AND oi_o.status IN ('open','held','billed')) as current_bill,
        (SELECT COALESCE(SUM(oi.quantity), 0)
         FROM order_items oi
         JOIN orders oi_o ON oi_o.id = oi.order_id
         WHERE oi_o.table_id = t.id
           AND oi_o.status IN ('open','held','billed')) as item_count,
        (SELECT COUNT(*) FROM orders o2
         WHERE o2.table_id = t.id
           AND o2.status IN ('open','held','billed')) as active_order_count
      FROM tables t
      ${waiterJoin}
      LEFT JOIN orders o ON o.id = (
        SELECT id FROM orders
        WHERE table_id = t.id
          AND status IN ('open','held','billed')
        -- Billed wins: a ready bill surfaces 'billing' even when a newer
        -- open order exists alongside it.
        ORDER BY CASE status WHEN 'billed' THEN 0 WHEN 'open' THEN 1 ELSE 2 END,
                 created_at DESC
        LIMIT 1
      )
      WHERE 1=1 ${visClause(db, 'tables', 't')}${waiterScope}
      ORDER BY t.floor_name, t.table_number
    `);
    if (scopeParams.length) stmt.bind(scopeParams);
    const rows = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    stmt.free();

    let changed = false;
    const byId = new Map(rows.map(r => [r.id, r]));
    const hostIds = new Set(rows.filter(r => r.merged_into).map(r => r.merged_into));

    // Project table status from active order state for non-manual statuses.
    // Pass 1: hosts / standalone tables (own order drives status). A merge
    // host with linked members is occupied even before its first order — the
    // party is seated; the group only dissolves on explicit settle/cancel.
    for (const row of rows) {
      if (row.merged_into) continue;
      const isManualStatus = row.status === 'reserved' || row.status === 'inactive';
      if (isManualStatus) {
        continue;
      }

      const projectedStatus = row.order_status
        ? (row.order_status === 'billed' ? 'billing' : 'occupied')
        : hostIds.has(row.id) ? 'occupied' : 'available';

      if (row.status !== projectedStatus) {
        // Status projection only — current_waiter_id is a SECTION assignment,
        // not a per-sitting marker. It survives table turnover (and free
        // tables) so the tile name + waiter phone scope persist; only an
        // explicit setWaiter/assignWaiter(null) unassigns.
        const updateStmt = db.prepare('UPDATE tables SET status=? WHERE id=?');
        updateStmt.run([projectedStatus, row.id]);
        updateStmt.free();
        row.status = projectedStatus;
        changed = true;
      }
    }

    // Pass 2: merged members mirror their host (order, bill, status). Only a
    // dangling link (host row deleted) is released here — everything else
    // dissolves via explicit events (payment, cancel, force reset, unmerge).
    for (const row of rows) {
      if (!row.merged_into) continue;
      const host = byId.get(row.merged_into);
      if (!host) {
        const rel = db.prepare('UPDATE tables SET merged_into=NULL, status=? WHERE id=?');
        rel.run(['available', row.id]);
        rel.free();
        // Section assignment survives the merge release — same ownership rule.
        row.merged_into = null;
        row.status = 'available';
        changed = true;
        continue;
      }
      row.active_order_id = host.active_order_id;
      row.order_status = host.order_status;
      row.order_created_at = host.order_created_at;
      row.current_bill = host.current_bill;
      row.item_count = host.item_count;
      row.active_order_count = host.active_order_count;
      row.host_table_number = host.table_number;
      if (row.status !== host.status) {
        const updateStmt = db.prepare('UPDATE tables SET status=? WHERE id=?');
        updateStmt.run([host.status, row.id]);
        updateStmt.free();
        row.status = host.status;
        changed = true;
      }
    }

    // Hosts expose their member list for the tile badge.
    for (const row of rows) {
      row.merged_members = rows
        .filter(r => r.merged_into === row.id)
        .map(r => ({ id: r.id, table_number: r.table_number }));
    }

    // Carried-in flag — a live order opened under a different shift than the
    // running one. forceReset's confirm warns on this; shares the shift
    // boundary source with getStats' carried split (opened_shift_id, v52).
    for (const row of rows) row.order_carried = false;
    if (hasColumn(db, 'orders', 'opened_shift_id')) {
      try {
        const cur = db.prepare('SELECT id FROM shifts WHERE closing_time IS NULL ORDER BY opening_time DESC LIMIT 1');
        const curId = cur.step() ? cur.getAsObject().id : null;
        cur.free();
        if (curId != null) {
          const cs = db.prepare(
            `SELECT COUNT(*) c FROM orders
             WHERE table_id = ? AND status IN ('open','held','billed')
               AND opened_shift_id IS NOT NULL AND opened_shift_id != ?`
          );
          const flagOf = new Map();
          for (const row of rows) {
            cs.bind([row.id, curId]);
            flagOf.set(row.id, cs.step() ? Number(cs.getAsObject().c) > 0 : false);
          }
          cs.free();
          for (const row of rows) {
            row.order_carried = row.merged_into
              ? (flagOf.get(row.merged_into) || false)
              : (flagOf.get(row.id) || false);
          }
        }
      } catch (_) { /* shift table absent in tests */ }
    }

    // Persist only when reconciliation actually changed rows.
    if (changed) {
      saveDb();
    }

    return rows;
  });

  ipcMain.handle('tables:add', (_, data) => {
    const deny = deniedFor('tables:add');
    if (deny) return deny;
    const db = getDb();
    const { table_number, capacity, floor_name } = data;
    try {
      const stmt = db.prepare(
        'INSERT INTO tables (table_number, capacity, floor_name) VALUES (?, ?, ?)'
      );
      stmt.run([table_number, capacity || 4, floor_name || 'Ground Floor']);
      const id = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
      stmt.free();
      saveDb();
      emitChanged('tables-changed');
      return { success: true, id };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('tables:update', (_, id, data) => {
    const deny = deniedFor('tables:update');
    if (deny) return deny;
    const db = getDb();
    try {
      const stmt = db.prepare(
        'UPDATE tables SET table_number=?, capacity=?, floor_name=? WHERE id=?'
      );
      stmt.run([data.table_number, data.capacity, data.floor_name, id]);
      stmt.free();
      saveDb();
      emitChanged('tables-changed');
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('tables:delete', (_, id, pin) => {
    const deny = deniedFor('tables:delete');
    if (deny) return deny;
    const db = getDb();
    // Check no active orders — 'billed' included: a bill generated but not
    // yet paid is still outstanding money sitting on this table.
    const activeStmt = db.prepare("SELECT id FROM orders WHERE table_id=? AND status IN ('open','held','billed')");
    activeStmt.bind([id]);
    let active = null;
    if (activeStmt.step()) {
      active = activeStmt.getAsObject();
    }
    activeStmt.free();
    if (active && active.id) return { success: false, error: 'Table has active orders' };
    const gate = requireTxnPin(db, pin, 'table_delete');
    if (!gate.ok) return { success: false, error: gate.error, lockedFor: gate.lockedFor };
    try {
      const tq = db.prepare('SELECT table_number FROM tables WHERE id=?');
      tq.bind([id]);
      const tRow = tq.step() ? tq.getAsObject() : null;
      tq.free();
      const stmt = db.prepare('DELETE FROM tables WHERE id=?');
      stmt.run([id]);
      stmt.free();
      writeAudit(db, {
        actorId: gate.owner.id, actorName: gate.owner.name,
        action: 'table_delete', entityType: 'table', entityId: id,
        entityLabel: tRow?.table_number || `#${id}`,
      });
      saveDb();
      emitChanged('tables-changed');
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('tables:setStatus', (_, id, status) => {
    const deny = deniedFor('tables:setStatus');
    if (deny) return deny;
    const db = getDb();
    try {
      // occupied/billing are DERIVED from live orders (getAll pass 1 rewrites
      // them every poll) — only manual statuses may be set by hand.
      const VALID = ['available', 'reserved', 'inactive'];
      if (!VALID.includes(status)) {
        return { success: false, error: `Cannot set '${status}' manually — it follows live orders` };
      }
      const scopeDeny = waiterTableDenied(db, id); // waiter can't flip another section's table
      if (scopeDeny) return scopeDeny;
      const stmt = db.prepare('UPDATE tables SET status=? WHERE id=?');
      stmt.run([status, id]);
      stmt.free();
      saveDb();
      emitChanged('tables-changed');
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('tables:setWaiter', (_, tableId, waiterId) => {
    const deny = deniedFor('tables:setWaiter');
    if (deny) return deny;
    const db = getDb();
    try {
      if (!hasColumn(db, 'tables', 'current_waiter_id')) {
        return { success: false, error: 'Waiter assignment not supported on this database version' };
      }
      // Access control lives in deniedFor('tables:setWaiter') — the OPS
      // 'tables.admin' perm is authoritative, so owner-granted non-manager
      // actors (Access drawer) are not denied by a stale role re-check here.
      const wid = waiterId === null || waiterId === undefined || waiterId === '' ? null : Number(waiterId);
      if (wid !== null) {
        const waiterStmt = db.prepare("SELECT id FROM users WHERE id=? AND role='waiter' AND is_active=1");
        waiterStmt.bind([wid]);
        const waiter = waiterStmt.step() ? waiterStmt.getAsObject() : null;
        waiterStmt.free();
        if (!waiter) {
          return { success: false, error: 'Invalid or inactive waiter user' };
        }
      }
      db.run('BEGIN');
      db._inTx = true;
      try {
        const stmt = db.prepare('UPDATE tables SET current_waiter_id=? WHERE id=?');
        stmt.run([wid, tableId]);
        stmt.free();
        // Keep live order attribution in sync with the floor assignment.
        if (hasColumn(db, 'orders', 'served_by')) {
          const os = db.prepare(
            "UPDATE orders SET served_by=?, updated_at=datetime('now','localtime') WHERE table_id=? AND status IN ('open','held','billed')"
          );
          os.run([wid, tableId]);
          os.free();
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
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Bulk section assignment — one waiter, many tables, single commit + emit.
  // Replaces N × tables:setWaiter round-trips from the roster UI.
  ipcMain.handle('tables:assignWaiter', (_, tableIds, waiterId) => {
    const deny = deniedFor('tables:assignWaiter');
    if (deny) return deny;
    const db = getDb();
    try {
      if (!hasColumn(db, 'tables', 'current_waiter_id')) {
        return { success: false, error: 'Waiter assignment not supported on this database version' };
      }
      const ids = (Array.isArray(tableIds) ? tableIds : []).map(Number).filter(n => Number.isFinite(n) && n > 0);
      const wid = waiterId === null || waiterId === undefined || waiterId === '' ? null : Number(waiterId);
      if (wid !== null) {
        const ws = db.prepare("SELECT id FROM users WHERE id=? AND role='waiter' AND is_active=1");
        ws.bind([wid]);
        const ok = ws.step();
        ws.free();
        if (!ok) return { success: false, error: 'Invalid or inactive waiter user' };
      }
      const setW = db.prepare('UPDATE tables SET current_waiter_id=? WHERE id=?');
      const setServed = hasColumn(db, 'orders', 'served_by')
        ? db.prepare("UPDATE orders SET served_by=?, updated_at=datetime('now','localtime') WHERE table_id=? AND status IN ('open','held','billed')")
        : null;
      db.run('BEGIN');
      db._inTx = true;
      try {
        for (const tid of ids) {
          setW.run([wid, tid]);
          if (setServed) setServed.run([wid, tid]);
        }
        setW.free();
        if (setServed) setServed.free();
        db.run('COMMIT');
        db._inTx = false;
      } catch (txErr) {
        try { db.run('ROLLBACK'); } catch (_) {}
        db._inTx = false;
        return { success: false, error: txErr.message };
      }
      saveDb();
      emitChanged('tables-changed');
      return { success: true, assigned: ids.length };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('tables:forceReset', async (_, id, pin = null) => {
    const deny = deniedFor('tables:forceReset');
    if (deny) return deny;
    const db = getDb();
    try {
      // Open/held orders cancel directly. BILLED orders need their live bill
      // voided first — skipping them was what made reset look broken: getAll's
      // order-projection re-marked the table 'billing' on the next poll.
      const openHeldStmt = db.prepare("SELECT id FROM orders WHERE table_id=? AND status IN ('open','held')");
      openHeldStmt.bind([id]);
      const activeOrders = [];
      while (openHeldStmt.step()) {
        activeOrders.push(openHeldStmt.getAsObject().id);
      }
      openHeldStmt.free();

      const billedStmt = db.prepare("SELECT id FROM orders WHERE table_id=? AND status='billed'");
      billedStmt.bind([id]);
      const billedOrders = [];
      while (billedStmt.step()) {
        billedOrders.push(billedStmt.getAsObject().id);
      }
      billedStmt.free();

      // Live (non-voided) bills behind those billed orders + payment state.
      const billRows = [];
      if (billedOrders.length) {
        const bs = db.prepare("SELECT id FROM bills WHERE order_id=? AND COALESCE(is_voided,0)=0");
        const ps = db.prepare("SELECT COUNT(*) c FROM payments WHERE bill_id=? AND status='completed'");
        for (const orderId of billedOrders) {
          bs.bind([orderId]);
          while (bs.step()) {
            const billId = bs.getAsObject().id;
            ps.bind([billId]);
            const paid = ps.step() ? Number(ps.getAsObject().c) > 0 : false;
            ps.reset();
            billRows.push({ billId, orderId, paid });
          }
        }
        bs.free();
        ps.free();
      }

      // Paid bills can only be voided through the owner path (refunds in-tx
      // + audit stamp). Preflight the PIN before ANY state changes so a
      // refused reset leaves nothing half-done.
      const paidRows = billRows.filter(r => r.paid);
      let owner = null;
      if (paidRows.length) {
        const scope = 'table_reset';
        const gate = requireTxnPin(db, pin, scope);
        if (!gate.ok) {
          return { success: false, error: gate.lockedFor ? `Paid bill(s) need the transaction PIN. Try again in ${gate.lockedFor}s` : 'Unpaid reset OK, but paid bill(s) need the transaction PIN', code: 'OWNER_PIN_REQUIRED', lockedFor: gate.lockedFor, paidBills: paidRows.length };
        }
        owner = gate.owner;
      }

      // Carried-in check — resetting an order opened under a previous shift
      // kills yesterday's running tab silently. Flagged for the UI confirm.
      let carried = false;
      try {
        const cur = db.prepare('SELECT id FROM shifts WHERE closing_time IS NULL ORDER BY opening_time DESC LIMIT 1');
        const curId = cur.step() ? cur.getAsObject().id : null;
        cur.free();
        const st = db.prepare('SELECT opened_shift_id FROM orders WHERE id=?');
        for (const orderId of activeOrders) {
          st.bind([orderId]);
          if (st.step()) {
            const osh = st.getAsObject().opened_shift_id;
            if (osh != null && curId != null && osh !== curId) carried = true;
          }
        }
        st.free();
      } catch (_) { /* opened_shift_id absent pre-v52 */ }

      // Atomic reset — bill voids, order cancels, table status and merge
      // dissolve commit together. A mid-reset failure must never leave a
      // half-voided table. cancelBill/releaseOrderPours nest via db._inTx.
      const { BillingTransactionService } = require('../../services/commercial/BillingTransactionService');
      const billingTx = new BillingTransactionService(db);
      let voidedBills = 0;
      db.run('BEGIN');
      db._inTx = true;
      try {
        // Void the live bills — each cancelBill reverses stock OUT, cancels its
        // order, recomputes the table, and (forceVoid) refunds payments in-tx.
        for (const { billId, paid } of billRows) {
          billingTx.cancelBill(billId, paid
            ? { forceVoid: true, voidedBy: owner.id, voidReason: 'table force reset' }
            : {});
          voidedBills += 1;
        }

        // Stranded billed orders (bill already voided long ago) still block the
        // tile — cancel them alongside open/held, releasing send-time pours so a
        // reset never reads as consumption-without-sale.
        const { releaseOrderPours } = require('../utils/pourConsume');
        for (const orderId of [...activeOrders, ...billedOrders]) {
          releaseOrderPours(db, orderId);
          const cancelStmt = db.prepare("UPDATE orders SET status='cancelled', updated_at=datetime('now','localtime') WHERE id=? AND status != 'cancelled'");
          cancelStmt.run([orderId]);
          cancelStmt.free();
        }

        // Reset table status to available. The section assignment survives —
        // a force-reset clears the sitting, not the staffing.
        const tableStmt = db.prepare('UPDATE tables SET status=? WHERE id=?');
        tableStmt.run(['available', id]);
        tableStmt.free();
        const rel = db.prepare("UPDATE tables SET merged_into=NULL, status='available' WHERE merged_into=? OR id=?");
        rel.run([id, id]);
        rel.free();

        db.run('COMMIT');
        db._inTx = false;
      } catch (txErr) {
        try { db.run('ROLLBACK'); } catch (_) {}
        db._inTx = false;
        throw txErr;
      }

      // Force-reset with paid bills is a money-reversal — audit it like a void.
      if (owner) {
        try {
          const tn = db.prepare('SELECT table_number FROM tables WHERE id=?');
          tn.bind([id]);
          const tnRow = tn.step() ? tn.getAsObject() : null;
          tn.free();
          writeAudit(db, {
            actorId: owner.id, actorName: owner.name,
            action: 'table_reset', entityType: 'table', entityId: id,
            entityLabel: tnRow?.table_number || `#${id}`,
            detail: `${voidedBills} paid bill(s) voided in force reset`,
          });
        } catch (_) { /* audit best-effort */ }
      }

      flushDbNow(); // bill voids + pour releases are stock/money commits — disk now
      emitChanged('tables-changed');
      return { success: true, cancelledOrders: activeOrders.length + billedOrders.length, voidedBills, carried };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Table-group merge: link member tables to a host. The host keeps the single
  // combined order/bill; members mirror its status (tables:getAll) and open
  // the host's cart. Items are poured by the caller before linking.
  ipcMain.handle('tables:mergeGroup', (_, hostId, memberIds) => {
    const deny = deniedFor('tables:mergeGroup');
    if (deny) return deny;
    const db = getDb();
    try {
      const ids = (memberIds || []).map(Number).filter(n => n && n !== Number(hostId));
      if (!ids.length) return { success: false, error: 'No member tables' };
      const tLedger = hasLedger(db, 'tables');
      const hostStmt = db.prepare(`SELECT id, merged_into${tLedger ? ', ledger' : ''} FROM tables WHERE id=?`);
      hostStmt.bind([hostId]);
      hostStmt.step();
      const host = hostStmt.getAsObject();
      hostStmt.free();
      if (!host || !host.id) return { success: false, error: 'Host table not found' };
      if (host.merged_into) return { success: false, error: 'Host is already part of another merge' };

      // Cross-ledger merge refused — one merged group settles on one bill,
      // and a bill lives in exactly one register.
      if (tLedger) {
        const hostLedger = Number(host.ledger) || 0;
        const memStmt = db.prepare('SELECT COALESCE(ledger,0) AS l FROM tables WHERE id=?');
        for (const mid of ids) {
          memStmt.bind([mid]);
          if (memStmt.step() && Number(memStmt.getAsObject().l) !== hostLedger) {
            memStmt.free();
            return { success: false, error: 'Cannot merge tables across registers' };
          }
        }
        memStmt.free();
      }

      const link = db.prepare("UPDATE tables SET merged_into=?, status='occupied' WHERE id=?");
      // Members that were themselves hosts carry their own members along.
      const rehome = db.prepare('UPDATE tables SET merged_into=? WHERE merged_into=?');
      for (const mid of ids) {
        link.run([hostId, mid]);
        rehome.run([hostId, mid]);
      }
      link.free();
      rehome.free();
      // Member orders repoint to the host — a survivor left on the member's
      // table_id escapes forceReset(host), the carried list's table label,
      // and the group bill. opened_shift_id is untouched (carry attribution
      // holds); pours key on order_id so they follow automatically.
      const repoint = db.prepare(
        "UPDATE orders SET table_id=? WHERE table_id=? AND status IN ('open','held','billed')"
      );
      for (const mid of ids) {
        repoint.run([hostId, mid]);
      }
      repoint.free();

      const occ = db.prepare("UPDATE tables SET status='occupied' WHERE id=? AND status='available'");
      occ.run([hostId]);
      occ.free();
      saveDb();
      emitChanged('tables-changed');
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Unlink one member (or the whole group when given the host). The combined
  // order stays on the host; released members go free.
  ipcMain.handle('tables:unmerge', (_, tableId) => {
    const deny = deniedFor('tables:unmerge');
    if (deny) return deny;
    const db = getDb();
    try {
      const stmt = db.prepare("UPDATE tables SET merged_into=NULL, status='available' WHERE id=? AND merged_into IS NOT NULL");
      stmt.run([tableId]);
      stmt.free();
      const grp = db.prepare("UPDATE tables SET merged_into=NULL, status='available' WHERE merged_into=?");
      grp.run([tableId]);
      grp.free();
      saveDb();
      emitChanged('tables-changed');
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Rename an area/floor — updates floor_name on every table in it so the
  // whole group (Garden, Hall…) renames in one shot.
  ipcMain.handle('tables:renameFloor', (_, oldName, newName) => {
    const deny = deniedFor('tables:renameFloor');
    if (deny) return deny;
    const db = getDb();
    try {
      const from = String(oldName || '').trim();
      const to = String(newName || '').trim();
      if (!from || !to) return { success: false, error: 'Floor name required' };
      if (from === to) return { success: true, updated: 0 };
      const stmt = db.prepare('UPDATE tables SET floor_name=? WHERE floor_name=?');
      stmt.run([to, from]);
      stmt.free();
      const changed = db.exec('SELECT changes() as n')[0].values[0][0];
      saveDb();
      emitChanged('tables-changed');
      return { success: true, updated: changed };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('tables:getFloors', () => {
    const db = getDb();
    try {
      const stmt = db.prepare(`SELECT DISTINCT floor_name FROM tables WHERE 1=1 ${visClause(db, 'tables')} ORDER BY floor_name`);
      const rows = [];
      while (stmt.step()) {
        rows.push(stmt.getAsObject());
      }
      stmt.free();
      return rows.map(r => r.floor_name);
    } catch (e) {
      console.error('tables:getFloors error:', e.message);
      return [];
    }
  });
}

module.exports = { registerTablesHandlers };

module.exports = { registerTablesHandlers };
