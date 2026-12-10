// electron/ipc/shifts.js
const { ipcMain, app } = require('electron');
const { getDb, saveDb, flushDbNow, getDbFilePath, isValidSQLiteDatabase, rotateBackups } = require('../../database/db');
const { visClause } = require('../utils/ledger');
const { deniedFor } = require('../utils/guard');
const fs = require('fs');
const path = require('path');

// Smart shift label — the 3pm line splits the lunch crew from the evening
// crew. Caller can always override; this is just the sensible default.
function autoShiftLabel() {
  return new Date().getHours() < 15 ? 'Morning' : 'Evening'
}

function registerShiftHandlers() {
  ipcMain.handle('shifts:getHistory', () => {
    const deny = deniedFor('shifts:getHistory');
    if (deny) return deny;
    const db = getDb();
    const stmt = db.prepare(`
      SELECT s.*, u1.name as opened_by_name, u2.name as closed_by_name
      FROM shifts s
      LEFT JOIN users u1 ON s.opened_by = u1.id
      LEFT JOIN users u2 ON s.closed_by = u2.id
      ORDER BY s.opening_time DESC
    `);
    const shifts = [];
    while (stmt.step()) {
      shifts.push(stmt.getAsObject());
    }
    stmt.free();
    return shifts;
  });

  ipcMain.handle('shifts:getCurrent', () => {
    const db = getDb();
    const stmt = db.prepare(`
      SELECT s.*, u.name as opened_by_name
      FROM shifts s
      LEFT JOIN users u ON s.opened_by = u.id
      WHERE s.closing_time IS NULL
      ORDER BY s.opening_time DESC
      LIMIT 1
    `);
    const shift = stmt.step() ? stmt.getAsObject() : null;
    stmt.free();
    if (!shift || !shift.id) {
      return null;
    }
    return shift;
  });

  ipcMain.handle('shifts:open', (_, data) => {
    const deny = deniedFor('shifts:open');
    if (deny) return deny;
    const db = getDb();
    const { opened_by, shift_name, opening_cash, notes } = data;
    try {
      // Guard: only one open shift at a time — repeated clicks must not pile up
      // ghost rows (a second open shift can never be reached by getCurrent).
      const openStmt = db.prepare('SELECT id FROM shifts WHERE closing_time IS NULL LIMIT 1');
      openStmt.step();
      const existing = openStmt.getAsObject();
      openStmt.free();
      if (existing && existing.id) {
        return { success: false, error: 'A shift is already open' };
      }
      const stmt = db.prepare(`
        INSERT INTO shifts (opened_by, shift_name, opening_time, opening_cash, notes)
        VALUES (?, ?, datetime('now','localtime'), ?, ?)
      `);
      // Negative float is a typo, not a debt — clamp at the door so the
      // drawer's expected-cash math never starts below zero.
      stmt.run([opened_by, shift_name || autoShiftLabel(), Math.max(0, Number(opening_cash) || 0), notes || '']);
      const shiftId = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
      stmt.free();
      flushDbNow(); // day boundary — shift open must land on disk
      return { success: true, shiftId };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('shifts:close', (_, id, data) => {
    const deny = deniedFor('shifts:close');
    if (deny) return deny;
    const db = getDb();
    const { closed_by, closing_cash, expected_closing_cash, cash_variance, cash_withdrawn, cash_carried, shift_notes, cash_denoms,
            next_opened_by, next_shift_name, next_opening_cash } = data;
    try {
      // Guard: only close a shift that is actually open — a second close would
      // silently overwrite closing_time and the settlement figures.
      const guardStmt = db.prepare('SELECT closing_time FROM shifts WHERE id = ?');
      guardStmt.bind([id]);
      const guardRow = guardStmt.step() ? guardStmt.getAsObject() : null;
      guardStmt.free();
      if (!guardRow) return { success: false, error: 'Shift not found' };
      if (guardRow.closing_time) return { success: false, error: 'Shift already closed' };

      // Atomic close: settle this shift AND open its successor in one
      // transaction — a crash between the two used to leave the drawer
      // in limbo (closed settlement with no live shift to bill against).
      let nextShiftId;
      db.run('BEGIN IMMEDIATE');
      try {
        const stmt = db.prepare(`
          UPDATE shifts
          SET closed_by = ?, closing_time = datetime('now','localtime'), closing_cash = ?, expected_closing_cash = ?, cash_variance = ?, cash_withdrawn = ?, cash_carried = ?, shift_notes = ?
          WHERE id = ?
        `);
        // Cash fields clamp at 0 — a typed '-' must not inflate the carry or
        // under-report the withdrawal. Variance stays signed on purpose.
        stmt.run([closed_by, Math.max(0, Number(closing_cash) || 0), Number(expected_closing_cash) || 0, Number(cash_variance) || 0, Math.max(0, Number(cash_withdrawn) || 0), Math.max(0, Number(cash_carried) || 0), shift_notes || '', id]);
        stmt.free();

        // Note-wise drawer count for the Daily Cash Book — [{d:500, n:943}].
        // Column lands with v99; older schemas just skip the detail.
        try {
          const { hasColumn } = require('../utils/ledger');
          if (Array.isArray(cash_denoms) && hasColumn(db, 'shifts', 'cash_denoms')) {
            const denomsJson = JSON.stringify(
              cash_denoms.map(x => ({ d: Number(x.d) || 0, n: Number(x.n) || 0 }))
                .filter(x => x.d > 0 && x.n > 0)
            );
            db.prepare('UPDATE shifts SET cash_denoms = ? WHERE id = ?').run([denomsJson, id]);
          }
        } catch (_) { /* denominations are nice-to-have — never block a close */ }

        // Auto-resume: the drawer never sleeps — settling ends this shift and
        // the next one opens immediately, carrying the leftover cash as its
        // float. A shift may run for days; close is just a cash handover.
        // Handover: at a manager switch the INCOMING owner is recorded —
        // next_opened_by differs from closed_by, and the log stays honest
        // about who counted (closed_by) vs who now owns the drawer.
        const nextStmt = db.prepare(`
          INSERT INTO shifts (opened_by, shift_name, opening_time, opening_cash, notes)
          VALUES (?, ?, datetime('now','localtime'), ?, '')
        `);
        nextStmt.run([next_opened_by || closed_by, next_shift_name || autoShiftLabel(), Math.max(0, Number(next_opening_cash != null ? next_opening_cash : cash_carried) || 0)]);
        nextStmt.free();
        nextShiftId = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
        db.run('COMMIT');
      } catch (txErr) {
        try { db.run('ROLLBACK') } catch (_) {}
        throw txErr;
      }

      flushDbNow(); // day boundary + the copy below reads the DB file

      // Auto-backup on shift close
      try {
        const dbPath = getDbFilePath();
        const backupDir = path.join(path.dirname(dbPath), 'backups', 'shifts');
        if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
        
        // Validate database before backup
        if (!isValidSQLiteDatabase(dbPath)) {
          console.warn('Shift close backup skipped: database validation failed');
        } else {
          const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
          const tempPath = path.join(backupDir, `hotel-krishiraj-shift-${timestamp}.tmp`);
          const finalPath = path.join(backupDir, `hotel-krishiraj-shift-${timestamp}.db`);
          
          // Atomic backup
          fs.copyFileSync(dbPath, tempPath);
          
          // Validate temp backup
          if (isValidSQLiteDatabase(tempPath)) {
            fs.renameSync(tempPath, finalPath);
            console.log('Shift close backup created:', finalPath);

            // Cloud outbox: durable queue for upload. Enqueue AFTER the
            // validated rename; failures never undo a valid close. If the
            // process dies before this line, uploader.reconcileOutbox()
            // picks the orphan snapshot up on next start.
            try {
              const outbox = require('../cloud/outbox');
              outbox.enqueueBackup({
                kind: 'shift_close',
                shiftId: id,
                businessDate: new Date().toISOString().slice(0, 10),
                filePath: finalPath,
              });
              try { require('../cloud/uploader').kick(); } catch (_) {}
            } catch (e) {
              console.warn('Cloud outbox enqueue failed:', e.message);
            }

            // Rotate backups (keep last 90)
            rotateBackups(backupDir, 90, 'hotel-krishiraj-shift-');
          } else {
            fs.unlinkSync(tempPath);
            console.warn('Shift close backup validation failed, temp file deleted');
          }
        }
      } catch (backupError) {
        console.warn('Shift close backup failed:', backupError.message);
        // Don't fail shift close if backup fails
      }
      
      return { success: true, nextShiftId };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // Suggested opening float for the next shift = last close's cash_carried.
  // Pre-v35 closes never recorded a carry — fall back to closing minus
  // withdrawn so the drawer count still prefills sensibly.
  ipcMain.handle('shifts:lastFloat', () => {
    const deny = deniedFor('shifts:lastFloat');
    if (deny) return deny;
    const db = getDb();
    const stmt = db.prepare(`
      SELECT cash_carried, closing_cash, cash_withdrawn
      FROM shifts
      WHERE closing_time IS NOT NULL
      ORDER BY closing_time DESC
      LIMIT 1
    `);
    const row = stmt.step() ? stmt.getAsObject() : null;
    stmt.free();
    if (!row) return { carried: 0 };
    // Only pre-v35 rows (cash_carried never written → NULL) need the
    // closing−withdrawn fallback. A recorded 0 is a real empty-drawer
    // carry and must not be disguised as cash on hand.
    const carried = row.cash_carried != null
      ? Number(row.cash_carried)
      : Math.max(0, Number(row.closing_cash || 0) - Number(row.cash_withdrawn || 0));
    return { carried };
  });

  ipcMain.handle('shifts:getById', (_, id) => {
    const db = getDb();
    const stmt = db.prepare(`
      SELECT s.*, u1.name as opened_by_name, u2.name as closed_by_name
      FROM shifts s
      LEFT JOIN users u1 ON s.opened_by = u1.id
      LEFT JOIN users u2 ON s.closed_by = u2.id
      WHERE s.id = ?
    `);
    stmt.bind([id]);
    const shift = stmt.step() ? stmt.getAsObject() : null;
    stmt.free();
    return shift;
  });

  ipcMain.handle('shifts:getStats', (_, shiftId) => {
    const deny = deniedFor('shifts:getStats');
    if (deny) return deny;
    if (!shiftId) return null;
    const db = getDb();
    const shiftStmt = db.prepare('SELECT opening_time, closing_time, opening_cash FROM shifts WHERE id=?');
    shiftStmt.bind([shiftId]);
    // getAsObject() does NOT step — without step() it returns {}, and the
    // undefined fields then explode the binds below ('unknown type').
    const shift = shiftStmt.step() ? shiftStmt.getAsObject() : null;
    shiftStmt.free();

    if (!shift || !shift.opening_time) return null;

    // Window starts at the PREVIOUS shift's close, not this one's open —
    // any bill settled in the gap (no shift running) still counts toward
    // this shift's drawer. With auto-resume the gap is ~zero, but manual
    // starts after a forgotten close make this matter.
    const prevStmt = db.prepare(`
      SELECT closing_time FROM shifts
      WHERE id != ? AND closing_time IS NOT NULL AND closing_time <= ?
      ORDER BY closing_time DESC LIMIT 1
    `);
    prevStmt.bind([shiftId, shift.opening_time]);
    const prev = prevStmt.step() ? prevStmt.getAsObject() : null;
    prevStmt.free();
    const windowStart = prev?.closing_time || shift.opening_time;

    // paid_at is stored in localtime — UTC toISOString() would drop bills
    // paid after local midnight from an overnight shift's expected cash.
    const endTime = shift.closing_time || db.exec("SELECT datetime('now','localtime') as t")[0].values[0][0];
    const stmt = db.prepare(`
      SELECT
        COUNT(*) as bill_count,
        COALESCE(SUM(grand_total), 0) as total_sales,
        COALESCE(SUM(food_subtotal), 0) as food_sales,
        COALESCE(SUM(liquor_subtotal), 0) as liquor_sales,
        COALESCE(SUM(discount_amount), 0) as discount_total
      FROM bills
      WHERE paid_at >= ? AND paid_at <= ?
        AND COALESCE(is_voided, 0) = 0 ${visClause(db, 'bills')}
    `);
    stmt.bind([windowStart, endTime]);
    const stats = stmt.step() ? stmt.getAsObject() : {};
    stmt.free();

    // Cash in the drawer = payments ledger, not bills.payment_method — a
    // split bill misattributes under the bill-level method (last method wins
    // the whole grand_total), a khata bill paid later stamps its payment row
    // on COLLECTION day not bill day, and refunds never subtracted. Payment
    // rows are stamped when money actually moves, so all three come out right.
    const cashStmt = db.prepare(`
      SELECT COALESCE(SUM(
        CASE WHEN p.status = 'refunded' THEN -p.amount ELSE p.amount END
      ), 0) AS cash_sales
      FROM payments p
      JOIN bills b ON p.bill_id = b.id
      WHERE p.method = 'cash' AND p.status IN ('completed', 'refunded')
        AND p.created_at >= ? AND p.created_at <= ?
        AND COALESCE(b.is_voided, 0) = 0 ${visClause(db, 'bills', 'b')}
    `);
    cashStmt.bind([windowStart, endTime]);
    const cashRow = cashStmt.step() ? cashStmt.getAsObject() : { cash_sales: 0 };
    cashStmt.free();
    stats.cash_sales = cashRow.cash_sales;

    // Payment breakdown — khata-pending split out like endOfDay so credit
    // never reads as cash in hand. sales_returns is optional (some builds
    // never create it) — treat its share as zero when the table is absent.
    const hasReturns = (db.exec(
      "SELECT COUNT(*) AS c FROM sqlite_master WHERE type='table' AND name='sales_returns'"
    )[0]?.values?.[0]?.[0] || 0) > 0;
    const returnsSql = hasReturns
      ? `- COALESCE((SELECT SUM(r.grand_total) FROM sales_returns r
                WHERE r.bill_id = bills.id), 0)`
      : '';
    const paymentStmt = db.prepare(`
      SELECT
        CASE WHEN khata_status = 'pending' THEN 'khata_pending'
             ELSE payment_method END AS payment_method,
        COUNT(*) as count,
        SUM(CASE WHEN khata_status = 'pending' THEN grand_total
              - COALESCE((SELECT SUM(p.amount) FROM payments p
                WHERE p.bill_id = bills.id AND p.status = 'completed'), 0)
              ${returnsSql}
              ELSE grand_total END) as total
      FROM bills
      WHERE paid_at >= ? AND paid_at <= ?
        AND COALESCE(is_voided, 0) = 0 ${visClause(db, 'bills')}
      GROUP BY CASE WHEN khata_status = 'pending' THEN 'khata_pending'
                    ELSE payment_method END
    `);
    paymentStmt.bind([windowStart, endTime]);
    const paymentBreakdown = [];
    while (paymentStmt.step()) {
      paymentBreakdown.push(paymentStmt.getAsObject());
    }
    paymentStmt.free();

    // Cash expenses recorded against this shift — they leave the drawer too,
    // so day-close expected cash must subtract them. Unlinked entries (made
    // while no shift was open, shift_id NULL) get swept in via created_at:
    // whichever shift was running when the entry was recorded absorbs it —
    // gap-time entries land on the next shift, and two same-date shifts can
    // never double-count since windows don't overlap.
    // Only money that actually left the drawer counts: 'pending' expenses
    // are promises, not outflows — they join on mark-paid (paid_at). For
    // shift-less rows the sweep keys on when cash moved (paid_at if set).
    const expTimeCol = (() => {
      try {
        const s = db.prepare(`SELECT name FROM pragma_table_info('expenses') WHERE name='paid_at'`);
        const found = s.step(); s.free();
        return found ? 'COALESCE(paid_at, created_at)' : 'created_at';
      } catch (_) { return 'created_at'; }
    })();
    // Guarded like pours/ovr — pre-expenses-migration schemas lack the
    // table and a bare prepare would blow up the whole stats response.
    let expRow = { cash_expenses: 0, cash_expense_count: 0 };
    try {
      const expStmt = db.prepare(`
        SELECT COALESCE(SUM(amount), 0) AS cash_expenses, COUNT(*) AS cash_expense_count
        FROM expenses
        WHERE payment_method = 'cash' AND status IN ('recorded','paid')
          AND (shift_id = ? OR (shift_id IS NULL AND ${expTimeCol} >= ? AND ${expTimeCol} <= ?))
      `);
      expStmt.bind([shiftId, windowStart, endTime]);
      const row = expStmt.step() ? expStmt.getAsObject() : null;
      expStmt.free();
      if (row) expRow = row;
    } catch (_) { /* expenses table absent on very old schemas */ }

    // Day-close warnings — pending khata billed in this window + orders never
    // settled. Surfaced in the close settlement so nothing slips past EOD.
    const khataStmt = db.prepare(`
      SELECT COUNT(*) as count, COALESCE(SUM(grand_total), 0) as total
      FROM bills
      WHERE paid_at >= ? AND paid_at <= ? AND khata_status = 'pending'
        AND COALESCE(is_voided, 0) = 0 ${visClause(db, 'bills')}
    `);
    khataStmt.bind([windowStart, endTime]);
    const khata = khataStmt.step() ? khataStmt.getAsObject() : { count: 0, total: 0 };
    khataStmt.free();

    const openOrdStmt = db.prepare(`SELECT COUNT(*) as count FROM orders WHERE status IN ('open','held','billed')`);
    openOrdStmt.step();
    const openOrders = openOrdStmt.getAsObject();
    openOrdStmt.free();

    // Rate-override audit — how many bill lines ran at a hand-typed rate
    // this shift, and the net ₹ swing vs the list price. bill_items gains
    // the cols at v43; pre-upgrade DBs just report zeroes.
    let ovr = { count: 0, diff: 0 };
    try {
      const ovrStmt = db.prepare(`
        SELECT COUNT(*) as count,
          COALESCE(SUM((bi.unit_price - bi.original_price) * bi.quantity), 0) as diff
        FROM bill_items bi
        JOIN bills b ON bi.bill_id = b.id
        WHERE bi.price_overridden = 1
          AND b.paid_at >= ? AND b.paid_at <= ?
          AND COALESCE(b.is_voided, 0) = 0 ${visClause(db, 'bills', 'b')}
      `);
      ovrStmt.bind([windowStart, endTime]);
      const ovrRow = ovrStmt.step() ? ovrStmt.getAsObject() : null;
      ovrStmt.free();
      if (ovrRow) ovr = { count: ovrRow.count || 0, diff: ovrRow.diff || 0 };
    } catch (_) { /* flag cols absent on pre-v43 schemas */ }

    // Carried detail — every live order with its running tab. opened_shift_id
    // (v52) keys the started-here vs carried-in split; pre-v52 orders fall
    // back to the window start so old rows still classify sensibly.
    let carriedOrders = [];
    try {
      const cStmt = db.prepare(`
        SELECT o.id, o.table_id, o.status, o.order_type, o.created_at, o.opened_shift_id,
               COALESCE(t.table_number, o.order_type) AS table_label,
               (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id) AS item_count,
               (SELECT COALESCE(SUM(oi.quantity * oi.unit_price), 0) FROM order_items oi WHERE oi.order_id = o.id) AS total
        FROM orders o LEFT JOIN tables t ON t.id = o.table_id
        WHERE o.status IN ('open','held','billed')
        ORDER BY o.created_at
      `);
      while (cStmt.step()) {
        const r = cStmt.getAsObject();
        r.carried_in = r.opened_shift_id != null
          ? r.opened_shift_id !== shiftId
          : String(r.created_at || '') < String(windowStart);
        carriedOrders.push(r);
      }
      cStmt.free();
    } catch (_) { /* opened_shift_id absent pre-v52 */ }
    const carriedIn = carriedOrders.filter(o => o.carried_in);

    // Pours in window — stock that left the shelf during this shift.
    // Billed pours carry bill_item_id; pours claimed by still-open tables sit
    // as unclaimed 'order' OUT movements (reason='pour'). Reversals excluded.
    // Grouped per item so the incoming manager sees "what poured". Top 8.
    let pours = []
    try {
      const pStmt = db.prepare(`
        SELECT ii.name AS item_name, COALESCE(SUM(sm.quantity), 0) AS qty, COUNT(*) AS lines
        FROM stock_movements sm
        LEFT JOIN inventory_items ii ON ii.id = sm.inventory_item_id
        WHERE sm.movement_type = 'out'
          AND COALESCE(sm.is_reversal, 0) = 0
          AND (sm.bill_item_id IS NOT NULL OR sm.reason = 'pour')
          AND sm.created_at >= ? AND sm.created_at <= ?
        GROUP BY sm.inventory_item_id
        ORDER BY qty DESC
        LIMIT 8
      `)
      pStmt.bind([windowStart, endTime])
      while (pStmt.step()) pours.push(pStmt.getAsObject())
      pStmt.free()
    } catch (_) { /* stock_movements cols absent on very old schemas */ }

    return {
      ...stats,
      opening_cash: shift.opening_cash,
      cash_expenses: expRow.cash_expenses,
      cash_expense_count: expRow.cash_expense_count || 0,
      payment_breakdown: paymentBreakdown,
      pending_khata_count: khata.count,
      pending_khata_total: khata.total,
      open_orders: openOrders.count,
      carried_orders: carriedOrders,
      carried_in_count: carriedIn.length,
      carried_in_total: carriedIn.reduce((s, o) => s + (Number(o.total) || 0), 0),
      overridden_lines: ovr.count,
      overridden_diff: ovr.diff,
      pours,
    };
  });
}

module.exports = { registerShiftHandlers };
