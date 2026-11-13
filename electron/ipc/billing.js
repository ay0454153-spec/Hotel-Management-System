// electron/ipc/billing.js
const { ipcMain } = require('electron');
const { getDb, saveDb, flushDbNow } = require('../../database/db');
const { buildUpiUrl, buildUpiQrDataUrl } = require('../utils/upi');
const { isVirtualPrinter, resolvePrintTarget } = require('../utils/silentPrint');
const { visClause, hasColumn } = require('../utils/ledger');
const { pinThrottleCheck, pinThrottleFail, pinThrottleReset, findOwnerByPin, requireOwnerPin } = require('../utils/pinGuard');
const { writeAudit } = require('../utils/audit');
const { getActor } = require('../utils/session');
const { emitChanged } = require('../utils/events');
const { getSaleLinePools } = require('../../services/excise/ExciseReportService');

// Per-bill TP/NTP badge — aggregates the excise pool replay's per-line
// attribution (getSaleLinePools: bill_item_id → {qty, ntp}) up to bill
// level. 'tp' = all liquor lines TP-sourced, 'ntp' = all NTP, 'mixed' =
// both, null = no attributed liquor lines (food-only bills stay unmarked).
function billPoolLabel(db, billIds) {
  const labels = new Map();
  if (!billIds.length) return labels;
  try {
    const pools = getSaleLinePools(db);
    const ph = billIds.map(() => '?').join(',');
    const stmt = db.prepare(
      `SELECT id, bill_id FROM bill_items WHERE bill_id IN (${ph})`
    );
    stmt.bind(billIds);
    const agg = new Map(); // bill_id → {qty, ntp}
    while (stmt.step()) {
      const r = stmt.getAsObject();
      const p = pools.get(r.id);
      if (!p) continue;
      const cur = agg.get(r.bill_id) || { qty: 0, ntp: 0 };
      cur.qty += Number(p.qty) || 0;
      cur.ntp += Number(p.ntp) || 0;
      agg.set(r.bill_id, cur);
    }
    stmt.free();
    for (const [bid, a] of agg) {
      const tp = a.qty - a.ntp;
      labels.set(bid, a.ntp > 0.0005 && tp > 0.0005 ? 'mixed' : a.ntp > 0.0005 ? 'ntp' : 'tp');
    }
  } catch (_) { /* pool replay unavailable — badges stay off */ }
  return labels;
}

function registerBillingHandlers() {
  // Debug logging handler for frontend
  ipcMain.handle('debug:log', (_, message) => {
    // console.log('[FRONTEND DEBUG]', message);
  });

  ipcMain.handle('billing:generateBill', async (_, data, print = true) => {
    const db = getDb()
    const {
      table_id, user_id, items, order_id,
      subtotal, food_subtotal, liquor_subtotal,
      gst_percent, gst_amount,
      food_gst_percent, food_gst_amount,
      liquor_excise_percent, liquor_excise_amount,
      discount_type, discount_value, discount_amount,
      grand_total, payment_method,
      khata_customer_name, created_by,
      idempotency_key,
    } = data

    try {
      // Quick orders (takeaway/delivery) are table-less: order_id anchors them.
      if ((!table_id && !order_id) || !items || items.length === 0) {
        return {
          success: false,
          error: 'Missing table_id/order_id or items'
        }
      }

      const { BillingTransactionService } = require('../../services/commercial/BillingTransactionService')
      const billingTx = new BillingTransactionService(db)

      const result = billingTx.generateBill({
        orderId: order_id || null,
        tableId: table_id,
        userId: user_id || null,
        items,
        totals: {
          subtotal, food_subtotal, liquor_subtotal,
          gst_percent, gst_amount,
          food_gst_percent, food_gst_amount,
          liquor_excise_percent, liquor_excise_amount,
          discount_type, discount_value, discount_amount,
          grand_total,
        },
        paymentMethod: payment_method || 'cash',
        khataCustomerName: khata_customer_name || null,
        createdBy: created_by || null,
        idempotencyKey: idempotency_key || null,
      })

      flushDbNow() // money commit — bill must be on disk before we return
      emitChanged('tables-changed') // order -> billed; floor tiles refresh
      emitChanged('service-changed', { scope: 'bills' })  // bill exists/paid — history refreshes

      // Handle printing if requested — after COMMIT so print failure cannot rollback the sale
      let printResult = null
      if (print) {
        try {
          printResult = await printBillInternal(db, result.billId)
        } catch (printError) {
          console.error('Print error in generateBill:', printError)
          // Don't fail billing if print fails
        }
      }

      return {
        success: true,
        billId: result.billId,
        billNumber: result.billNumber,
        orderId: result.orderId,
        lowCounterWarning: false,
        lowCounterItems: [],
        printResult,
      }

    } catch (e) {
      console.error('generateBill error:', e)
      return { success: false, error: e.message }
    }
  })

  // Internal print function (shared with printBill handler)
  async function printBillInternal(db, billId) {
    const bill = getBillData(db, billId)
    if (!bill) throw new Error('Bill not found')

    // Get printer settings
    const paperSizeStmt = db.prepare("SELECT value FROM settings WHERE key='thermal_paper_size'")
    paperSizeStmt.step()
    const paperSize = paperSizeStmt.getAsObject()?.value || '80mm'
    paperSizeStmt.free()

    const fontSizeStmt = db.prepare("SELECT value FROM settings WHERE key='thermal_font_size'")
    fontSizeStmt.step()
    const fontSize = fontSizeStmt.getAsObject()?.value || 'medium'
    fontSizeStmt.free()

    const copiesStmt = db.prepare("SELECT value FROM settings WHERE key='thermal_copies'")
    copiesStmt.step()
    const copies = parseInt(copiesStmt.getAsObject()?.value || '1')
    copiesStmt.free()

    const footerTextStmt = db.prepare("SELECT value FROM settings WHERE key='receipt_footer_text'")
    footerTextStmt.step()
    const footerText = footerTextStmt.getAsObject()?.value || ''
    footerTextStmt.free()

    const printerNameStmt = db.prepare("SELECT value FROM settings WHERE key='thermal_printer_name'")
    printerNameStmt.step()
    const printerName = printerNameStmt.getAsObject()?.value || ''
    printerNameStmt.free()

    const { BrowserWindow } = require('electron')
    let printWin = null
    let printIssued = false
    let printSettled = false

    try {
      const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0]

      printWin = new BrowserWindow({
        width: 400,
        height: 800,
        show: false,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
        }
      })

      // UPI QR on every receipt when a UPI ID is configured — cash customers
      // can scan-pay too (matches client's old Sahee bills). Best-effort.
      const upiQrDataUrl = bill.upi_id ? await buildUpiQrDataUrl(bill) : null;

      const receiptHTML = buildReceiptHTML(bill, paperSize, fontSize, footerText, upiQrDataUrl)
      await printWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(receiptHTML)}`)

      // Empty printer name → Windows default printer. Silent to any
      // physical target; OS dialog only when the target is virtual.
      const printTarget = await resolvePrintTarget(printWin.webContents, printerName);
      const silentMode = !printTarget.virtual;
      const printOptions = {
        silent: silentMode,
        printBackground: true,
        deviceName: printTarget.deviceName || undefined,
        copies: copies,
        pageSize: {
          width: paperSize === '58mm' ? 58000 : 80000,
          height: 297000,
        },
        margins: {
          marginType: 'custom',
          top: 0, bottom: 0, left: 0, right: 0,
        }
      }

      await Promise.race([
        new Promise((resolve, reject) => {
          printIssued = true;
          printWin.webContents.print(printOptions, (success, reason) => {
            // Close only from inside the callback — the native print job is
            // done by now, so destroying the WebContents is safe.
            printSettled = true;
            try { if (printWin && !printWin.isDestroyed()) printWin.close(); } catch (_) {}
            if (success) resolve()
            else reject(new Error(reason || 'Print failed'))
          })
        }),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Print timeout')), silentMode ? 15000 : 120000)
        )
      ])

      printWin = null
      if (win && !win.isDestroyed()) win.focus()
      return { success: true }
    } catch (err) {
      if (printWin && !printWin.isDestroyed()) {
        // Never destroy while a native print call is still in-flight —
        // that crashes the whole process (see ticketPrint.js).
        const w = printWin;
        if (printSettled || !printIssued) {
          try { w.close() } catch (_) {}
        } else {
          const sweep = setTimeout(() => { try { if (!w.isDestroyed()) w.destroy(); } catch (_) {} }, 120000);
          if (sweep.unref) sweep.unref();
        }
      }
      const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0]
      if (win && !win.isDestroyed()) win.focus()
      return { success: false, error: err.message }
    }
  }

  ipcMain.handle('billing:completePayment', (_, billId, paymentMethod, khataCustomerName = null, khataCustomerId = null, amount = null, idempotencyKey = null) => {
    const db = getDb();
    try {
      // Phase 8: atomic payment — BillingTransactionService -> PaymentService.
      // Money settlement only; never touches stock. Khata records no payment
      // row (credit sale — collection happens via billing:collectKhata).
      // amount omitted/null → full settlement (existing behavior); a smaller
      // amount records a partial payment and leaves the bill unpaid.
      // idempotencyKey (optional): a retry of the same key replays the stored
      // result instead of double-recording the payment.
      const { BillingTransactionService } = require('../../services/commercial/BillingTransactionService');
      const billingTx = new BillingTransactionService(db);
      const result = billingTx.completePayment({
        billId,
        paymentMethod: paymentMethod || 'cash',
        khataCustomerName: khataCustomerName || null,
        khataCustomerId: khataCustomerId || null,
        amount: (amount === null || amount === undefined || amount === '') ? null : Number(amount),
        idempotencyKey: idempotencyKey || null
      });

      flushDbNow();
      emitChanged('tables-changed') // settle released (or re-latched) the table
      emitChanged('service-changed', { scope: 'bills' })

      // Preserve V1 return shape: include the updated table row when present.
      let updatedTable = null;
      if (result.orderId) {
        const orderRow = db.prepare('SELECT table_id FROM orders WHERE id = ?');
        orderRow.bind([result.orderId]);
        const hasOrder = orderRow.step();
        const tableId = hasOrder ? orderRow.getAsObject().table_id : null;
        orderRow.free();
        if (tableId) {
          const tStmt = db.prepare('SELECT * FROM tables WHERE id = ?');
          tStmt.bind([tableId]);
          if (tStmt.step()) updatedTable = tStmt.getAsObject();
          tStmt.free();
        }
      }

      if (updatedTable) {
        return { success: true, table: updatedTable, ...result };
      }
      return { success: true, ...result };
    } catch (e) {
      return { success: false, error: e.message, code: e.code || null };
    }
  });

  ipcMain.handle('billing:getBill', (_, id) => {
    const db = getDb();
    const billStmt = db.prepare(`
      SELECT b.*, o.notes as order_notes, COALESCE(b.table_label, t.table_number) as table_number, t.floor_name,
        u.name as cashier_name,
        COALESCE(b.customer_name, o.customer_name) as customer_name,
        COALESCE(b.customer_phone, o.customer_phone) as customer_phone,
        b.customer_address,
        rs.value as restaurant_name,
        ra.value as restaurant_address,
        rp.value as restaurant_phone,
        rg.value as restaurant_gstin
      FROM bills b
      LEFT JOIN orders o ON b.order_id = o.id
      LEFT JOIN tables t ON o.table_id = t.id
      LEFT JOIN users u ON b.created_by = u.id
      LEFT JOIN settings rs ON rs.key='restaurant_name'
      LEFT JOIN settings ra ON ra.key='restaurant_address'
      LEFT JOIN settings rp ON rp.key='restaurant_phone'
      LEFT JOIN settings rg ON rg.key='restaurant_gstin'
      WHERE b.id=? ${visClause(db, 'bills', 'b')}
    `);
    billStmt.bind([id]);
    billStmt.step();
    const bill = billStmt.getAsObject();
    billStmt.free();

    if (!bill || !bill.id) return null;

    const itemsStmt = db.prepare(`
      SELECT oi.id, oi.item_name, oi.quantity, oi.unit_price, (oi.quantity * oi.unit_price) as total,
        oi.original_price, oi.price_overridden, oi.menu_item_id,
        mi.barcode, mi.short_code, ii.barcode as inv_barcode, ii.scm_item_code
      FROM order_items oi
      LEFT JOIN menu_items mi ON oi.menu_item_id = mi.id
      LEFT JOIN inventory_items ii ON mi.inventory_item_id = ii.id
      WHERE oi.order_id=? ORDER BY oi.id
    `);
    itemsStmt.bind([bill.order_id]);
    const items = [];
    while (itemsStmt.step()) {
      items.push(itemsStmt.getAsObject());
    }
    itemsStmt.free();
    bill.items = items;

    // Per-line TP/NTP source — bill_items.order_item_id links the excise
    // pool attribution back to the order lines shown in the bill view.
    try {
      const pools = getSaleLinePools(db);
      const biStmt = db.prepare(
        `SELECT bi.id, bi.order_item_id,
                COALESCE(NULLIF(TRIM(ii.display_name),''), ii.name) AS source_name
         FROM bill_items bi
         LEFT JOIN inventory_items ii ON ii.id = bi.inventory_item_id
         WHERE bi.bill_id = ?`
      );
      biStmt.bind([id]);
      const linePool = new Map(); // order_item_id → 'tp'|'ntp'|'mixed'
      const lineSrc = new Map();  // order_item_id → source SKU name
      while (biStmt.step()) {
        const r = biStmt.getAsObject();
        if (r.source_name && !lineSrc.has(r.order_item_id)) lineSrc.set(r.order_item_id, r.source_name);
        const p = pools.get(r.id);
        if (!p) continue;
        const ntp = Number(p.ntp) || 0, tp = (Number(p.qty) || 0) - ntp;
        linePool.set(r.order_item_id,
          ntp > 0.0005 && tp > 0.0005 ? 'mixed' : ntp > 0.0005 ? 'ntp' : 'tp');
      }
      biStmt.free();
      items.forEach((it) => {
        it.pool = linePool.get(it.id) || null;
        it.source_name = lineSrc.get(it.id) || null;
      });
    } catch (_) { /* pools unavailable — lines stay unmarked */ }
    bill.pool = billPoolLabel(db, [bill.id]).get(bill.id) || null;

    // Return state — bill_items carry the per-line cap the Return modal
    // needs; returns[] is the credit-note trail. Guarded for pre-v103 DBs.
    bill.bill_items = [];
    bill.returns = [];
    bill.returned_total = 0;
    try {
      const hasRetTbl = (() => {
        const s = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='sales_returns'");
        const ok = s.step(); s.free(); return ok;
      })();
      const retCol = hasRetTbl ? 'COALESCE(bi.returned_quantity,0) as returned_quantity,' : '0 as returned_quantity,';
      const biStmt2 = db.prepare(
        `SELECT bi.id as bill_item_id, bi.order_item_id, bi.menu_item_id, bi.inventory_item_id,
                bi.item_name_snapshot as item_name, bi.quantity, bi.unit_price, bi.line_total,
                ${retCol} bi.peg_size_ml
         FROM bill_items bi WHERE bi.bill_id = ? ORDER BY bi.id`
      );
      biStmt2.bind([bill.id]);
      const bItems = [];
      while (biStmt2.step()) bItems.push(biStmt2.getAsObject());
      biStmt2.free();
      bill.bill_items = bItems;
      if (hasRetTbl) {
        const rStmt = db.prepare(
          `SELECT r.id, r.return_number, r.grand_total, r.refund_method, r.reason, r.created_at,
                  u.name as returned_by_name
           FROM sales_returns r LEFT JOIN users u ON r.returned_by = u.id
           WHERE r.bill_id = ? ORDER BY r.id`
        );
        rStmt.bind([bill.id]);
        const rets = [];
        while (rStmt.step()) rets.push(rStmt.getAsObject());
        rStmt.free();
        for (const r of rets) {
          const riStmt = db.prepare('SELECT bill_item_id, item_name, quantity, unit_price, line_total FROM sales_return_items WHERE return_id = ?');
          riStmt.bind([r.id]);
          const rItems = [];
          while (riStmt.step()) rItems.push(riStmt.getAsObject());
          riStmt.free();
          r.items = rItems;
        }
        bill.returns = rets;
        bill.returned_total = rets.reduce((s, r) => s + Number(r.grand_total || 0), 0);
      }
    } catch (_) { /* pre-v103 — bill stays return-free */ }

    // Payments ledger — the authoritative split-payment breakdown.
    // paid_amount/remaining/payment_state are derived, never stored.
    const payStmt = db.prepare(
      `SELECT id, amount, method, reference, status, created_at
       FROM payments WHERE bill_id = ? ORDER BY id`
    );
    payStmt.bind([bill.id]);
    const payments = [];
    while (payStmt.step()) {
      payments.push(payStmt.getAsObject());
    }
    payStmt.free();
    bill.payments = payments;
    // Net collected = completed − refunded (refund rows ride the void + the
    // new sales-return path). What the customer still owes is the bill total
    // minus returned share minus net collected.
    const completedTotal = payments
      .filter(p => p.status === 'completed')
      .reduce((s, p) => s + Number(p.amount || 0), 0);
    const refundedTotal = payments
      .filter(p => p.status === 'refunded')
      .reduce((s, p) => s + Number(p.amount || 0), 0);
    bill.paid_amount = Math.max(0, completedTotal - refundedTotal);
    const effectiveTotal = Math.max(0, Number(bill.grand_total) - bill.returned_total);
    bill.effective_total = effectiveTotal;
    bill.remaining = Math.max(0, effectiveTotal - bill.paid_amount);
    bill.payment_state = bill.is_voided
      ? 'voided'
      : bill.paid_amount >= effectiveTotal - 0.001
        ? 'paid'
        : bill.paid_amount > 0 ? 'partially_paid' : 'unpaid';

    return bill;
  });

  ipcMain.handle('billing:getRecent', (_, limit) => {
    const db = getDb();
    const stmt = db.prepare(`
    const poolLabels = billPoolLabel(db, bills.map(b => b.id));
    for (const b of bills) b.pool = poolLabels.get(b.id) || null;
      SELECT b.*, COALESCE(b.table_label, t.table_number) as table_number, u.name as cashier_name
      FROM bills b
      LEFT JOIN orders o ON b.order_id = o.id
      LEFT JOIN tables t ON o.table_id = t.id
      LEFT JOIN users u ON b.created_by = u.id
      WHERE 1=1 ${visClause(db, 'bills', 'b')}
      ORDER BY b.id DESC
      LIMIT ?
    `);
    stmt.bind([limit || 20]);
    const bills = [];
    while (stmt.step()) {
      bills.push(stmt.getAsObject());
    }
    stmt.free();
    return bills;
  });

  ipcMain.handle('billing:getByDateRange', (_, startDate, endDate) => {
    const db = getDb();
    const stmt = db.prepare(`
      SELECT b.*, COALESCE(b.table_label, t.table_number) as table_number, t.floor_name
      FROM bills b
      LEFT JOIN orders o ON b.order_id = o.id
      LEFT JOIN tables t ON o.table_id = t.id
      WHERE date(b.paid_at) BETWEEN date(?) AND date(?) ${visClause(db, 'bills', 'b')}
      ORDER BY b.paid_at DESC
    `);
    stmt.bind([startDate, endDate]);
    const bills = [];
    while (stmt.step()) {
      bills.push(stmt.getAsObject());
    }
    stmt.free();
    return bills;
  });

  // EOD payment-method correction — the Payment Breakdown verify step.
  // bills.payment_method and every payments-ledger row move TOGETHER inside
  // one transaction: drawer cash math reads payments.method, so updating only
  // the bill would silently split the two truth sources. payment_corrections
  // (v68) is the audit trail — who, when, old→new, optional reason.
  ipcMain.handle('billing:updatePaymentMethod', (_, billId, newMethod, correctedBy = null, reason = '') => {
    const db = getDb();
    const VALID = ['cash', 'card', 'upi'];
    try {
      const m = String(newMethod || '').toLowerCase();
      if (!VALID.includes(m)) return { success: false, error: `Method must be one of ${VALID.join(', ')}` };

      const bStmt = db.prepare('SELECT id, bill_number, grand_total, payment_method, khata_status, is_voided FROM bills WHERE id = ?');
      bStmt.bind([billId]);
      const bill = bStmt.step() ? bStmt.getAsObject() : null;
      bStmt.free();
      if (!bill) return { success: false, error: 'Bill not found' };
      if (Number(bill.is_voided)) return { success: false, error: 'Voided bill cannot be corrected' };
      if (bill.khata_status === 'pending') return { success: false, error: 'Khata-pending bill — collect it from the Khata screen' };
      if (String(bill.payment_method) === m) return { success: false, error: `Already ${m}` };

      // Split bills carry more than one completed ledger method — collapsing
      // them to a single method would misstate two of the three positions.
      const payStatus = hasColumn(db, 'payments', 'status') ? `AND status IN ('completed','refunded')` : '';
      const pmStmt = db.prepare(`SELECT COUNT(DISTINCT method) AS n FROM payments WHERE bill_id = ? ${payStatus}`);
      pmStmt.bind([billId]);
      const pm = pmStmt.step() ? pmStmt.getAsObject() : { n: 0 };
      pmStmt.free();
      if ((pm.n || 0) > 1) return { success: false, error: 'Split payment — void and re-bill to correct' };

      db.run('BEGIN TRANSACTION');
      try {
        const u1 = db.prepare('UPDATE bills SET payment_method = ? WHERE id = ?');
        u1.run([m, billId]); u1.free();
        const u2 = db.prepare(`UPDATE payments SET method = ? WHERE bill_id = ? ${payStatus}`);
        u2.run([m, billId]); u2.free();
        const u3 = db.prepare(
          'INSERT INTO payment_corrections (bill_id, old_method, new_method, amount, corrected_by, reason) VALUES (?,?,?,?,?,?)'
        );
        u3.run([billId, bill.payment_method, m, bill.grand_total, correctedBy, String(reason || '').trim()]);
        u3.free();
        db.run('COMMIT');
      } catch (e) {
        try { db.run('ROLLBACK') } catch (_) {}
        throw e;
      }
      flushDbNow();
      emitChanged('service-changed', { scope: 'bills' });
      return { success: true, old_method: bill.payment_method, new_method: m };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // Corrections audit for a date — EOD verify list marks edited bills.
  ipcMain.handle('billing:getPaymentCorrections', (_, date) => {
    const db = getDb();
    try {
      const stmt = db.prepare(`
        SELECT pc.bill_id, pc.old_method, pc.new_method, pc.amount, pc.reason,
               pc.created_at, u.name AS corrected_by_name
        FROM payment_corrections pc
        LEFT JOIN users u ON pc.corrected_by = u.id
        WHERE date(pc.created_at) = date(?)
        ORDER BY pc.id
      `);
      stmt.bind([date]);
      const rows = [];
      while (stmt.step()) rows.push(stmt.getAsObject());
      stmt.free();
      return rows;
    } catch (e) { return []; } // table absent on pre-v68 clients
  });

  ipcMain.handle('billing:getTodayStats', () => {
    const db = getDb();

    const total = db.prepare(`
      SELECT
        COUNT(*) as bill_count,
        COALESCE(SUM(grand_total), 0) as total_amount,
        COALESCE(SUM(CASE WHEN khata_status = 'pending'
          THEN grand_total ELSE 0 END), 0) as khata_amount
      FROM bills
      WHERE date(paid_at) = date('now', 'localtime')
        AND COALESCE(is_voided, 0) = 0 ${visClause(db, 'bills')}
    `);
    total.step();
    const totalResult = total.getAsObject();
    total.free();

    // Cash actually in hand — payments ledger by method, not the bill-level
    // method (splits misattribute; khata collects land on collection day;
    // refund rows subtract). Voided bills excluded via the join.
    const cash = db.prepare(`
      SELECT COALESCE(SUM(
        CASE WHEN p.status = 'refunded' THEN -p.amount ELSE p.amount END
      ), 0) as cash_amount
      FROM payments p
      JOIN bills b ON p.bill_id = b.id
      WHERE p.method = 'cash' AND p.status IN ('completed', 'refunded')
        AND date(p.created_at) = date('now', 'localtime')
        AND COALESCE(b.is_voided, 0) = 0 ${visClause(db, 'bills', 'b')}
    `);
    cash.step();
    const cashResult = cash.getAsObject();
    cash.free();

    return {
      bill_count: totalResult?.bill_count || 0,
      total_amount: totalResult?.total_amount || 0,
      khata_amount: totalResult?.khata_amount || 0,
      cash_amount: cashResult?.cash_amount || 0,
    };
  });

  ipcMain.handle('billing:getTableKhata', (_, tableId) => {
    try {
      const db = getDb();
      const resultStmt = db.prepare(`
        SELECT
          COUNT(*) as pendingCount,
          COALESCE(SUM(b.grand_total), 0) as totalPending
        FROM bills b
        JOIN orders o ON b.order_id = o.id
        WHERE o.table_id = ?
          AND b.khata_status = 'pending' ${visClause(db, 'bills', 'b')}
      `);
      resultStmt.bind([tableId]);
      resultStmt.step();
      const result = resultStmt.getAsObject();
      resultStmt.free();
      return result || { pendingCount: 0, totalPending: 0 };
    } catch (e) {
      return { pendingCount: 0, totalPending: 0 };
    }
  });

  ipcMain.handle('billing:printBill', async (event, billId) => {
    const db = getDb();

    // Get full bill data
    const bill = getBillData(db, billId);
    if (!bill) return { success: false, error: 'Bill not found' };

    // Get printer settings
    const paperSizeStmt = db.prepare(
      "SELECT value FROM settings WHERE key='thermal_paper_size'"
    );
    paperSizeStmt.step();
    const paperSize = paperSizeStmt.getAsObject()?.value || '80mm';
    paperSizeStmt.free();

    const fontSizeStmt = db.prepare(
      "SELECT value FROM settings WHERE key='thermal_font_size'"
    );
    fontSizeStmt.step();
    const fontSize = fontSizeStmt.getAsObject()?.value || 'medium';
    fontSizeStmt.free();

    const copiesStmt = db.prepare(
      "SELECT value FROM settings WHERE key='thermal_copies'"
    );
    copiesStmt.step();
    const copies = parseInt(copiesStmt.getAsObject()?.value || '1');
    copiesStmt.free();

    const footerTextStmt = db.prepare(
      "SELECT value FROM settings WHERE key='receipt_footer_text'"
    );
    footerTextStmt.step();
    const footerText = footerTextStmt.getAsObject()?.value || '';
    footerTextStmt.free();

    const printerNameStmt = db.prepare(
      "SELECT value FROM settings WHERE key='thermal_printer_name'"
    );
    printerNameStmt.step();
    const printerName = printerNameStmt.getAsObject()?.value || '';
    printerNameStmt.free();

    let printWin = null;
    let printIssued = false;
    let printSettled = false;
    let win = null; // hoisted — catch block restores focus on it

    try {
      const { BrowserWindow } = require('electron');
      win = BrowserWindow.fromWebContents(event.sender);

      // Create a hidden window to render and print the receipt
      printWin = new BrowserWindow({
        width: 400,
        height: 800,
        show: false,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
        }
      });

      // Build receipt HTML — UPI QR on every bill when a UPI ID is configured.
      const upiQrDataUrl = bill.upi_id ? await buildUpiQrDataUrl(bill) : null;

      const receiptHTML = buildReceiptHTML(bill, paperSize, fontSize, footerText, upiQrDataUrl);

      // Load the HTML content
      await printWin.loadURL(
        `data:text/html;charset=utf-8,${
          encodeURIComponent(receiptHTML)
        }`
      );

      // Print options — empty name resolves to the Windows default;
      // silent to physical targets, OS dialog only for virtual drivers.
      const printTarget = await resolvePrintTarget(printWin.webContents, printerName);
      const silentMode = !printTarget.virtual;
      const printOptions = {
        silent: silentMode,
        printBackground: true,
        deviceName: printTarget.deviceName || undefined,
        copies: copies,
        pageSize: {
          width: paperSize === '58mm' ? 58000 : 80000,
          height: 297000,
        },
        margins: {
          marginType: 'custom',
          top: 0, bottom: 0, left: 0, right: 0,
        }
      };

      await Promise.race([
        new Promise((resolve, reject) => {
          printIssued = true;
          printWin.webContents.print(printOptions,
            (success, reason) => {
              // Close only from inside the callback — the native print job is
              // done by now, so destroying the WebContents is safe.
              printSettled = true;
              try { if (printWin && !printWin.isDestroyed()) printWin.close(); } catch (_) {}
              if (success) resolve()
              else {
                // Provide specific error messages based on common issues
                if (reason && reason.includes('cancelled')) {
                  reject(new Error('Print was cancelled.'))
                } else if (!printerName) {
                  reject(new Error('No printer selected. Please select a printer in Settings.'))
                } else if (reason && reason.includes('not found')) {
                  reject(new Error(`Printer "${printerName}" not found. Please check printer name in Settings.`))
                } else if (reason && reason.includes('offline')) {
                  reject(new Error(`Printer "${printerName}" is offline. Please check printer connection and power.`))
                } else if (reason && reason.includes('paper')) {
                  reject(new Error('Printer paper may be empty or jammed. Please check printer.'))
                } else {
                  reject(new Error(reason || 'Print failed. Please check printer connection and try again.'))
                }
              }
            }
          )
        }),
        new Promise((_, reject) =>
          setTimeout(
            () => reject(new Error(
              printerName 
                ? `Print timeout — Printer "${printerName}" is not responding. Check if printer is connected, powered on, and has paper.`
                : 'Print timeout — No printer selected. Please select a printer in Settings.'
            )),
            silentMode ? 15000 : 120000
          )
        )
      ])

      printWin = null;
      // Restore focus to main window after print — prevents "first click ignored" bug
      if (win && !win.isDestroyed()) win.focus();
      return { success: true };

    } catch (err) {
      if (printWin && !printWin.isDestroyed()) {
        // Never destroy while a native print call is still in-flight —
        // that crashes the whole process (see ticketPrint.js).
        const w = printWin;
        if (printSettled || !printIssued) {
          try { w.close() } catch (_) {}
        } else {
          const sweep = setTimeout(() => { try { if (!w.isDestroyed()) w.destroy(); } catch (_) {} }, 120000);
          if (sweep.unref) sweep.unref();
        }
      }
      // Always restore focus to main window even on print failure
      if (win && !win.isDestroyed()) win.focus();
      return { success: false, error: err.message };
    }
  });

  // Generate a shareable PDF of the bill. Reuses buildReceiptHTML — the single
  // receipt renderer — so the PDF matches the printed receipt exactly.
  ipcMain.handle('billing:billToPDF', async (event, billId) => {
    const db = getDb();
    const bill = getBillData(db, billId);
    if (!bill) return { success: false, error: 'Bill not found' };

    const paperSizeStmt = db.prepare("SELECT value FROM settings WHERE key='thermal_paper_size'");
    paperSizeStmt.step();
    const paperSize = paperSizeStmt.getAsObject()?.value || '80mm';
    paperSizeStmt.free();
    const footerTextStmt = db.prepare("SELECT value FROM settings WHERE key='receipt_footer_text'");
    footerTextStmt.step();
    const footerText = footerTextStmt.getAsObject()?.value || '';
    footerTextStmt.free();

    const { BrowserWindow, dialog } = require('electron');
    const win = BrowserWindow.fromWebContents(event.sender) || BrowserWindow.getAllWindows()[0];
    let pdfWin = null;
    try {
      const upiQrDataUrl = bill.upi_id ? await buildUpiQrDataUrl(bill) : null;

      const receiptHTML = buildReceiptHTML(bill, paperSize, 'medium', footerText, upiQrDataUrl);
      pdfWin = new BrowserWindow({
        width: 400, height: 800, show: false,
        webPreferences: { nodeIntegration: false, contextIsolation: true }
      });
      await pdfWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(receiptHTML)}`);

      const pdfData = await pdfWin.webContents.printToPDF({
        printBackground: true,
        pageSize: { width: paperSize === '58mm' ? 58000 : 80000, height: 297000 },
        margins: { marginType: 'custom', top: 0, bottom: 0, left: 0, right: 0 }
      });
      pdfWin.close(); pdfWin = null;

      const safeNo = String(bill.bill_number || billId).replace(/[^A-Za-z0-9_-]/g, '_');
      const { canceled, filePath } = await dialog.showSaveDialog(win, {
        title: 'Save Bill PDF',
        defaultPath: `HotelBarDost_Bill_${safeNo}.pdf`,
        filters: [{ name: 'PDF', extensions: ['pdf'] }]
      });
      if (canceled || !filePath) return { success: false, cancelled: true };

      require('fs').writeFileSync(filePath, pdfData);
      if (win && !win.isDestroyed()) win.focus();
      return { success: true, filePath };
    } catch (err) {
      if (pdfWin) { try { pdfWin.close() } catch (_) {} }
      if (win && !win.isDestroyed()) win.focus();
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('billing:getPrinters', async (event) => {
    try {
      const { BrowserWindow } = require('electron');
      const win = BrowserWindow.fromWebContents(event.sender);
      const printers = await win.webContents.getPrintersAsync();
      return printers.map(p => ({
        name: p.name,
        isDefault: p.isDefault,
        status: p.status,
      }));
    } catch (err) {
      return [];
    }
  });

  ipcMain.handle('billing:testPrint', async (event) => {
    const db = getDb();

    // Get printer settings
    const paperSizeStmt = db.prepare(
      "SELECT value FROM settings WHERE key='thermal_paper_size'"
    );
    paperSizeStmt.step();
    const paperSize = paperSizeStmt.getAsObject()?.value || '80mm';
    paperSizeStmt.free();

    const fontSizeStmt = db.prepare(
      "SELECT value FROM settings WHERE key='thermal_font_size'"
    );
    fontSizeStmt.step();
    const fontSize = fontSizeStmt.getAsObject()?.value || 'medium';
    fontSizeStmt.free();

    const printerNameStmt = db.prepare(
      "SELECT value FROM settings WHERE key='thermal_printer_name'"
    );
    printerNameStmt.step();
    const printerName = printerNameStmt.getAsObject()?.value || '';
    printerNameStmt.free();

    const restaurantNameStmt = db.prepare(
      "SELECT value FROM settings WHERE key='restaurant_name'"
    );
    restaurantNameStmt.step();
    const restaurantName = restaurantNameStmt.getAsObject()?.value || 'HotelBarDost Bar & Restaurant';
    restaurantNameStmt.free();

    const footerTextStmt = db.prepare(
      "SELECT value FROM settings WHERE key='receipt_footer_text'"
    );
    footerTextStmt.step();
    const footerText = footerTextStmt.getAsObject()?.value || '';
    footerTextStmt.free();

    let printWin = null;
    let printIssued = false;
    let printSettled = false;

    try {
      const { BrowserWindow } = require('electron');
      const win = BrowserWindow.fromWebContents(event.sender);

      // Create a hidden window to render and print the test receipt
      printWin = new BrowserWindow({
        width: 400,
        height: 800,
        show: false,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
        }
      });

      // Build test receipt HTML
      const widthMm = paperSize === '58mm' ? 52 : 72;
      const fontSizeMap = {
        'small': paperSize === '58mm' ? '8px' : '10px',
        'medium': paperSize === '58mm' ? '10px' : '12px',
        'large': paperSize === '58mm' ? '12px' : '14px'
      };
      const baseFontSize = fontSizeMap[fontSize] || fontSizeMap['medium'];
      const customFooter = footerText.trim() || 'Thank you for visiting! ** Please visit again **';
      const testHTML = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    font-family: 'Courier New', monospace;
    font-size: ${baseFontSize};
    width: ${widthMm}mm;
    color: #000;
    background: #fff;
    padding: 4px;
  }
  .center { text-align: center; }
  .bold { font-weight: 700; }
  .divider-dash { border-top: 1px dashed #000; margin: 4px 0; }
  .divider-solid { border-top: 1px solid #000; margin: 4px 0; }
  .row-space { display: flex; justify-content: space-between; margin-bottom: 2px; }
  .total-row { font-size: calc(${baseFontSize} + 2px); font-weight: 700; }
</style>
</head>
<body>

<div class="center bold" style="font-size:14px; text-transform:uppercase; margin-bottom:4px">
  ${restaurantName}
</div>
<div class="center" style="font-size:10px; margin-bottom:4px">
  TEST PRINT
</div>

<div class="divider-dash"></div>

<div class="row-space">
  <span>Date:</span>
  <span>${new Date().toLocaleString('en-IN', {
    day:'2-digit', month:'2-digit', year:'numeric',
    hour:'2-digit', minute:'2-digit', hour12:true
  })}</span>
</div>

<div class="divider-dash"></div>

<div class="row-space">
  <span>Sample Item 1</span>
  <span>₹100.00</span>
</div>
<div class="row-space">
  <span>Sample Item 2</span>
  <span>₹150.00</span>
</div>

<div class="divider-solid"></div>

<div class="row-space total-row">
  <span>TOTAL</span>
  <span>₹250.00</span>
</div>

<div class="divider-dash" style="margin-top:8px"></div>

<div class="center" style="margin:6px 0; font-size:10px">
  ${customFooter.split('\n').map(line => `<div>${line}</div>`).join('')}
</div>
<div class="center" style="font-size:9px">Powered by HotelBarDost</div>

</body>
</html>`;

      // Load the HTML content
      await printWin.loadURL(
        `data:text/html;charset=utf-8,${
          encodeURIComponent(testHTML)
        }`
      );

      // Wait for content to load
      await new Promise(resolve =>
        printWin.webContents.once('did-finish-load', resolve)
      );

      // Print options — empty name resolves to the Windows default;
      // silent to physical targets, OS dialog only for virtual drivers.
      const printTarget = await resolvePrintTarget(printWin.webContents, printerName);
      const silentMode = !printTarget.virtual;
      const printOptions = {
        silent: silentMode,
        printBackground: true,
        deviceName: printTarget.deviceName || undefined,
        copies: 1,
        pageSize: {
          width: paperSize === '58mm' ? 58000 : 80000,
          height: 297000,
        },
        margins: {
          marginType: 'custom',
          top: 0, bottom: 0, left: 0, right: 0,
        }
      };

      await Promise.race([
        new Promise((resolve, reject) => {
          printIssued = true;
          printWin.webContents.print(printOptions,
            (success, reason) => {
              // Close only from inside the callback — the native print job is
              // done by now, so destroying the WebContents is safe.
              printSettled = true;
              try { if (printWin && !printWin.isDestroyed()) printWin.close(); } catch (_) {}
              if (success) resolve()
              else {
                // Provide specific error messages based on common issues
                if (reason && reason.includes('cancelled')) {
                  reject(new Error('Print was cancelled.'))
                } else if (!printerName) {
                  reject(new Error('No printer selected. Please select a printer in Settings.'))
                } else if (reason && reason.includes('not found')) {
                  reject(new Error(`Printer "${printerName}" not found. Please check printer name in Settings.`))
                } else if (reason && reason.includes('offline')) {
                  reject(new Error(`Printer "${printerName}" is offline. Please check printer connection and power.`))
                } else if (reason && reason.includes('paper')) {
                  reject(new Error('Printer paper may be empty or jammed. Please check printer.'))
                } else {
                  reject(new Error(reason || 'Print failed. Please check printer connection and try again.'))
                }
              }
            }
          )
        }),
        new Promise((_, reject) =>
          setTimeout(
            () => reject(new Error(
              printerName 
                ? `Print timeout — Printer "${printerName}" is not responding. Check if printer is connected, powered on, and has paper.`
                : 'Print timeout — No printer selected. Please select a printer in Settings.'
            )),
            silentMode ? 15000 : 120000
          )
        )
      ])

      printWin = null;
      return { success: true };

    } catch (err) {
      if (printWin && !printWin.isDestroyed()) {
        // Never destroy while a native print call is still in-flight —
        // that crashes the whole process (see ticketPrint.js).
        const w = printWin;
        if (printSettled || !printIssued) {
          try { w.close() } catch (_) {}
        } else {
          const sweep = setTimeout(() => { try { if (!w.isDestroyed()) w.destroy(); } catch (_) {} }, 120000);
          if (sweep.unref) sweep.unref();
        }
      }
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('billing:getKhataBills', () => {
    const db = getDb();
    const stmt = db.prepare(`
      SELECT b.*,
        COALESCE(b.table_label, t.table_number) as table_number,
        t.floor_name,
        u.name as cashier_name,
        cu.name as collected_by_name
      FROM bills b
      LEFT JOIN orders o ON b.order_id = o.id
      LEFT JOIN tables t ON o.table_id = t.id
      LEFT JOIN users u ON b.created_by = u.id
      LEFT JOIN users cu ON b.collected_by = cu.id
      WHERE b.khata_status IS NOT NULL ${visClause(db, 'bills', 'b')}
      ORDER BY b.paid_at DESC
    `);
    const bills = [];
    while (stmt.step()) {
      bills.push(stmt.getAsObject());
    }
    stmt.free();
    return bills;
  });

  ipcMain.handle('billing:collectKhata', (_, billId, collectedBy, collectionMethod, partialAmount = null, idempotencyKey = null) => {
    const db = getDb();
    try {
      // Phase 8: atomic Khata collection via PaymentService — auditable
      // payments row per collection, pending-status guard, over-collection
      // and double-collection rejected. Outstanding tracked via grand_total
      // reduction (existing mechanism preserved). idempotencyKey (optional):
      // a retry of the same key replays the stored collection result.
      const { PaymentService } = require('../../services/commercial/PaymentService');
      const paymentService = new PaymentService(db);
      const result = paymentService.collectKhata({
        billId,
        collectedBy: collectedBy || null,
        method: collectionMethod || 'cash',
        amount: partialAmount,
        idempotencyKey: idempotencyKey || null
      });

      flushDbNow(); // khata collection is a money commit
      return { success: true, ...result };
    } catch (e) {
      return { success: false, error: e.message, code: e.code || null };
    }
  });

  // Khata collections log — every completed payment on a khata bill IS a
  // collection (the bill-time path records no payment row for credit sales).
  ipcMain.handle('billing:getKhataCollections', () => {
    const db = getDb();
    const stmt = db.prepare(`
      SELECT p.id, p.bill_id, p.amount, p.method, p.completed_at, p.created_at,
        b.bill_number, b.khata_customer_name, b.customer_id,
        c.name as cust_name, u.name as collected_by_name
      FROM payments p
      JOIN bills b ON b.id = p.bill_id
      LEFT JOIN customers c ON c.id = b.customer_id
      LEFT JOIN users u ON u.id = p.collected_by
      WHERE b.khata_status IS NOT NULL AND p.status = 'completed' ${visClause(db, 'bills', 'b')}
      ORDER BY p.completed_at DESC
    `);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    stmt.free();
    return rows;
  });

  ipcMain.handle('billing:getKhataSummary', () => {
    const db = getDb();

    // Pending khata bills with per-bill collected total + linked customer.
    // Outstanding = grand_total − SUM(completed payments); grand_total is the
    // immutable original bill amount. The customers JOIN is guarded so the
    // summary still works on DBs lacking the table (pre-migration-25).
    const hasCustomers = (() => {
      const s = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='customers'");
      const ok = s.step(); s.free(); return ok;
    })();
    const hasCustId = (() => {
      const s = db.prepare("PRAGMA table_info(bills)");
      let ok = false; while (s.step()) { if (s.getAsObject().name === 'customer_id') ok = true; } s.free(); return ok;
    })();
    // group_id requires the customers.group_id column (migration 27); the
    // customer_groups join additionally requires the table. Guarded so the
    // summary still works on pre-27 schemas.
    const hasGroupId = (() => {
      const s = db.prepare("PRAGMA table_info(customers)");
      let ok = false; while (s.step()) { if (s.getAsObject().name === 'group_id') ok = true; } s.free(); return ok;
    })();
    const hasGroups = hasGroupId && (() => {
      const s = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='customer_groups'");
      const ok = s.step(); s.free(); return ok;
    })();
    const billsStmt = db.prepare(`
      SELECT
        b.id, b.bill_number, b.grand_total, b.paid_at,
        b.khata_customer_name, b.khata_status,
        ${hasCustId ? 'b.customer_id,' : 'NULL as customer_id,'}
        COALESCE(b.table_label, t.table_number) as table_number,
        ${hasCustomers ? 'c.name as cust_name, c.phone as cust_phone, c.address as cust_address,' : "NULL as cust_name, NULL as cust_phone, NULL as cust_address,"}
        ${hasGroupId ? 'c.group_id,' : 'NULL as group_id,'}
        ${hasGroups ? 'cg.name as group_name,' : 'NULL as group_name,'}
        COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.bill_id = b.id AND p.status = 'completed'), 0) as collected,
        COALESCE((SELECT SUM(r.grand_total) FROM sales_returns r WHERE r.bill_id = b.id), 0) as returned
      FROM bills b
      LEFT JOIN orders o ON b.order_id = o.id
      LEFT JOIN tables t ON o.table_id = t.id
      ${hasCustomers ? 'LEFT JOIN customers c ON b.customer_id = c.id' : ''}
      ${hasGroups ? 'LEFT JOIN customer_groups cg ON c.group_id = cg.id' : ''}
      WHERE b.khata_status = 'pending' ${visClause(db, 'bills', 'b')}
      ORDER BY b.paid_at DESC
    `);
    const allBills = [];
    while (billsStmt.step()) {
      const r = billsStmt.getAsObject();
      // A return against a Khata bill reduces what the customer owes — the
      // uncollected share was never paid out as a refund, it just disappears.
      r.outstanding = Math.max(0, Number(r.grand_total) - Number(r.collected) - Number(r.returned));
      allBills.push(r);
    }
    billsStmt.free();

    // Group by customer_id when linked, else normalized legacy name.
    // customer_id is the primary identity — never merge two ids on name, and
    // never auto-link a legacy name to a customer.
    const groups = new Map();
    for (const b of allBills) {
      const linked = b.customer_id != null;
      const key = linked ? `id:${b.customer_id}` : `name:${(b.khata_customer_name || 'Unknown').toLowerCase().trim()}`;
      if (!groups.has(key)) {
        groups.set(key, {
          customer_id: linked ? b.customer_id : null,
          customer: linked ? (b.cust_name || b.khata_customer_name || 'Customer') : (b.khata_customer_name || 'Unknown'),
          phone: linked ? (b.cust_phone || '') : '',
          address: linked ? (b.cust_address || '') : '',
          group_id: linked ? (b.group_id ?? null) : null,
          group_name: linked ? (b.group_name || null) : null,
          linked,
          bill_count: 0,
          total_amount: 0,
          oldest_bill: b.paid_at,
          bills: []
        });
      }
      const g = groups.get(key);
      g.bill_count += 1;
      g.total_amount += b.outstanding;
      if (b.paid_at && (!g.oldest_bill || b.paid_at < g.oldest_bill)) g.oldest_bill = b.paid_at;
      g.bills.push(b);
    }
    const byCustomer = Array.from(groups.values()).sort((a, b) => b.total_amount - a.total_amount);

    const totalPending = byCustomer.reduce((s, c) => s + c.total_amount, 0);
    const pendingCount = allBills.length;

    const recentlyCollectedStmt = db.prepare(`
      SELECT b.*,
        COALESCE(b.table_label, t.table_number) as table_number,
        u.name as collected_by_name
      FROM bills b
      LEFT JOIN orders o ON b.order_id = o.id
      LEFT JOIN tables t ON o.table_id = t.id
      LEFT JOIN users u ON b.collected_by = u.id
      WHERE b.khata_status = 'collected' ${visClause(db, 'bills', 'b')}
      ORDER BY b.collected_at DESC
      LIMIT 10
    `);
    const recentlyCollected = [];
    while (recentlyCollectedStmt.step()) {
      recentlyCollected.push(recentlyCollectedStmt.getAsObject());
    }
    recentlyCollectedStmt.free();

    return {
      totalPending,
      pendingCount,
      byCustomer,
      recentlyCollected,
    };
  });

  ipcMain.handle('billing:getKitchenHistory', (_, dateFilter) => {
    const db = getDb();
    try {
      // Accept a single date string or a { from, to } range
      const rf = (dateFilter && typeof dateFilter === 'object') ? dateFilter : {};
      const single = (typeof dateFilter === 'string' && dateFilter) ? dateFilter : null;
      // Local date — toISOString() is UTC, wrong 00:00–05:30 IST.
      const from = rf.from || single || new Date().toLocaleDateString('en-CA');
      const to = rf.to || single || from;

      // Get all bills in the date range. COALESCE(paid_at, billed_at) — a bill
      // that was generated but never payment-completed (e.g. khata settled at
      // bill time) has paid_at NULL; it still belongs in history on its billed
      // date, otherwise it vanishes here while showing in Khata outstanding.
      const billsStmt = db.prepare(`
        SELECT b.id, b.bill_number,
          b.grand_total, b.payment_method,
          b.discount_amount, b.discount_type, b.is_voided,
          COALESCE(b.paid_at, b.billed_at) as paid_at, b.khata_status,
          b.khata_customer_name,
          o.id as order_id, o.order_type,
          ${hasColumn(db, 'orders', 'served_by') ? 'w.name' : 'NULL'} as waiter_name,
          COALESCE(b.table_label, t.table_number) as table_number, t.floor_name
        FROM bills b
        JOIN orders o ON b.order_id = o.id
        LEFT JOIN tables t ON o.table_id = t.id
        ${hasColumn(db, 'orders', 'served_by') ? 'LEFT JOIN users w ON w.id = o.served_by' : ''}
        WHERE date(COALESCE(b.paid_at, b.billed_at)) BETWEEN date(?) AND date(?) ${visClause(db, 'bills', 'b')}
        ORDER BY COALESCE(b.paid_at, b.billed_at) DESC
      `);
      billsStmt.bind([from, to]);
      const bills = [];
      while (billsStmt.step()) {
        bills.push(billsStmt.getAsObject());
      }
      billsStmt.free();

      const result = [];
      const oiFlags = hasColumn(db, 'order_items', 'price_overridden')
        ? ', oi.original_price, oi.price_overridden' : '';

      for (const bill of bills) {
        // Get food items for this order
        const foodItemsStmt = db.prepare(`
          SELECT oi.item_name, oi.quantity, oi.menu_item_id,
            oi.unit_price, ii.is_liquor,
            c.name as category_name,
            mi.barcode, mi.short_code, ii.barcode as inv_barcode, ii.scm_item_code${oiFlags}
          FROM order_items oi
          LEFT JOIN menu_items mi
            ON oi.menu_item_id = mi.id
          LEFT JOIN inventory_items ii
            ON mi.inventory_item_id = ii.id
          LEFT JOIN categories c
            ON mi.category_id = c.id
          WHERE oi.order_id = ?
            AND (ii.is_liquor IS NULL
                 OR ii.is_liquor = 0)
        `);
        foodItemsStmt.bind([bill.order_id]);
        const foodItems = [];
        while (foodItemsStmt.step()) {
          foodItems.push(foodItemsStmt.getAsObject());
        }
        foodItemsStmt.free();

        if (foodItems.length > 0) {
          // Mixed-bill flag — this view lists food items only while
          // grand_total is the whole bill; the bar half lives in
          // getBarHistory. Lets the screen warn that the two don't reconcile.
          const otherStmt = db.prepare(`
            SELECT 1 as x
            FROM order_items oi
            LEFT JOIN menu_items mi ON oi.menu_item_id = mi.id
            LEFT JOIN inventory_items ii ON mi.inventory_item_id = ii.id
            WHERE oi.order_id = ? AND ii.is_liquor = 1
            LIMIT 1
          `);
          otherStmt.bind([bill.order_id]);
          const hasOther = otherStmt.step();
          otherStmt.free();
          result.push({
            ...bill,
            has_other: hasOther ? 1 : 0,
            items: foodItems,
          });
        }
      }

      return result;
    } catch (e) {
      return [];
    }
  });

  ipcMain.handle('billing:getBarHistory', (_, dateFilter) => {
    const db = getDb();
    try {
      // Accept a single date string or a { from, to } range
      const rf = (dateFilter && typeof dateFilter === 'object') ? dateFilter : {};
      const single = (typeof dateFilter === 'string' && dateFilter) ? dateFilter : null;
      // Local date — toISOString() is UTC, wrong 00:00–05:30 IST.
      const from = rf.from || single || new Date().toLocaleDateString('en-CA');
      const to = rf.to || single || from;

      const billsStmt = db.prepare(`
        SELECT b.id, b.bill_number,
          b.grand_total, b.payment_method,
          b.discount_amount, b.discount_type, b.is_voided,
          COALESCE(b.paid_at, b.billed_at) as paid_at, b.khata_status,
          b.khata_customer_name,
          o.id as order_id, o.order_type,
          ${hasColumn(db, 'orders', 'served_by') ? 'w.name' : 'NULL'} as waiter_name,
          COALESCE(b.table_label, t.table_number) as table_number, t.floor_name
        FROM bills b
        JOIN orders o ON b.order_id = o.id
        LEFT JOIN tables t ON o.table_id = t.id
        ${hasColumn(db, 'orders', 'served_by') ? 'LEFT JOIN users w ON w.id = o.served_by' : ''}
        WHERE date(COALESCE(b.paid_at, b.billed_at)) BETWEEN date(?) AND date(?) ${visClause(db, 'bills', 'b')}
        ORDER BY COALESCE(b.paid_at, b.billed_at) DESC
      `);
      billsStmt.bind([from, to]);
      const bills = [];
      while (billsStmt.step()) {
        bills.push(billsStmt.getAsObject());
      }
      billsStmt.free();

      const result = [];
      const oiFlags = hasColumn(db, 'order_items', 'price_overridden')
        ? ', oi.original_price, oi.price_overridden' : '';

      for (const bill of bills) {
        // Get liquor items for this order
        const liquorItemsStmt = db.prepare(`
          SELECT oi.item_name, oi.quantity, oi.menu_item_id,
            oi.unit_price, mi.peg_size_ml,
            ii.is_liquor,
            mi.barcode, mi.short_code, ii.barcode as inv_barcode, ii.scm_item_code${oiFlags}
          FROM order_items oi
          LEFT JOIN menu_items mi ON oi.menu_item_id = mi.id
          LEFT JOIN inventory_items ii
            ON mi.inventory_item_id = ii.id
          WHERE oi.order_id = ?
            AND ii.is_liquor = 1
        `);
        liquorItemsStmt.bind([bill.order_id]);
        const liquorItems = [];
        while (liquorItemsStmt.step()) {
          liquorItems.push(liquorItemsStmt.getAsObject());
        }
        liquorItemsStmt.free();

        if (liquorItems.length > 0) {
          // Mixed-bill flag — food half of this bill lives in getKitchenHistory.
          const otherStmt = db.prepare(`
            SELECT 1 as x
            FROM order_items oi
            LEFT JOIN menu_items mi ON oi.menu_item_id = mi.id
            LEFT JOIN inventory_items ii ON mi.inventory_item_id = ii.id
            WHERE oi.order_id = ? AND (ii.is_liquor IS NULL OR ii.is_liquor = 0)
            LIMIT 1
          `);
          otherStmt.bind([bill.order_id]);
          const hasOther = otherStmt.step();
          otherStmt.free();
          result.push({
            ...bill,
            has_other: hasOther ? 1 : 0,
            items: liquorItems,
          });
        }
      }

      return result;
    } catch (e) {
      return [];
    }
  });

  ipcMain.handle('billing:getBilledOrder', (_, tableId) => {
    try {
      const db = getDb();
      const billStmt = db.prepare(`
        SELECT b.id, b.bill_number,
          b.grand_total, o.id as order_id,
          o.table_id
        FROM bills b
        JOIN orders o ON b.order_id = o.id
        WHERE o.table_id = ?
          AND o.status = 'billed' ${visClause(db, 'bills', 'b')}
        ORDER BY b.id DESC
        LIMIT 1
      `);
      billStmt.bind([tableId]);
      billStmt.step();
      const bill = billStmt.getAsObject();
      billStmt.free();
      if (!bill || !bill.id) return null;

      const itemsStmt = db.prepare(`
        SELECT oi.menu_item_id, oi.item_name, oi.quantity, oi.unit_price
          ${hasColumn(db, 'order_items', 'price_overridden') ? ', oi.original_price, oi.price_overridden' : ''}
        FROM order_items oi
        WHERE oi.order_id = ?
      `);
      itemsStmt.bind([bill.order_id]);
      const items = [];
      while (itemsStmt.step()) {
        items.push(itemsStmt.getAsObject());
      }
      itemsStmt.free();
      bill.items = items;
      return bill;
    } catch (e) {
      return null;
    }
  });

  // Billed order lookup by order id — used for table-less quick orders
  // (takeaway/delivery) where getBilledOrder(tableId) cannot apply.
  ipcMain.handle('billing:getBillByOrder', (_, orderId) => {
    try {
      const db = getDb();
      const billStmt = db.prepare(`
        SELECT b.id, b.bill_number, b.subtotal,
          b.food_gst_amount, b.liquor_excise_amount, b.gst_amount,
          b.discount_type, b.discount_value, b.discount_amount,
          b.grand_total, b.payment_method, b.paid_at,
          b.khata_status, b.khata_customer_name,
          ${hasColumn(db, 'payments', 'status')
            ? `COALESCE((SELECT SUM(p.amount) FROM payments p
                        WHERE p.bill_id = b.id AND p.status = 'completed'), 0)`
            : '0'} as paid_amount,
          o.id as order_id,
          o.table_id
        FROM bills b
        JOIN orders o ON b.order_id = o.id
        WHERE o.id = ?
          AND o.status IN ('billed','paid') ${visClause(db, 'bills', 'b')}
        ORDER BY b.id DESC
        LIMIT 1
      `);
      billStmt.bind([orderId]);
      billStmt.step();
      const bill = billStmt.getAsObject();
      billStmt.free();
      if (!bill || !bill.id) return null;
      {
        const paid = Number(bill.paid_amount || 0);
        const total = Number(bill.grand_total || 0);
        bill.remaining = Math.max(0, total - paid);
        bill.payment_state = paid >= total - 0.001 ? 'paid' : paid > 0 ? 'partially_paid' : 'unpaid';
      }

      const itemsStmt = db.prepare(`
        SELECT oi.menu_item_id, oi.item_name, oi.quantity, oi.unit_price
          ${hasColumn(db, 'order_items', 'price_overridden') ? ', oi.original_price, oi.price_overridden' : ''}
        FROM order_items oi
        WHERE oi.order_id = ?
      `);
      itemsStmt.bind([bill.order_id]);
      const items = [];
      while (itemsStmt.step()) {
        items.push(itemsStmt.getAsObject());
      }
      itemsStmt.free();
      bill.items = items;
      return bill;
    } catch (e) {
      return null;
    }
  });

  // All billed orders on a table with per-bill payment state — used by the
  // multi-bill picker. Payment state is derived from the payments ledger
  // (completed rows), never stored. Returns [] when none.
  ipcMain.handle('billing:getTableBills', (_, tableId) => {
    try {
      const db = getDb();
      const stmt = db.prepare(`
        SELECT b.id as bill_id, b.bill_number, b.grand_total, b.paid_at,
          b.payment_method, b.khata_status, b.khata_customer_name,
          b.is_voided, b.billed_at,
          o.id as order_id, o.status as order_status, o.customer_name,
          COALESCE((SELECT SUM(p.amount) FROM payments p
                    WHERE p.bill_id = b.id AND p.status = 'completed'), 0)
          - COALESCE((SELECT SUM(p.amount) FROM payments p
                    WHERE p.bill_id = b.id AND p.status = 'refunded'), 0) as paid_amount,
          COALESCE((SELECT SUM(r.grand_total) FROM sales_returns r
                    WHERE r.bill_id = b.id), 0) as returned_total
        FROM bills b
        JOIN orders o ON b.order_id = o.id
        WHERE o.table_id = ?
          AND o.status = 'billed'
          AND b.is_voided = 0 ${visClause(db, 'bills', 'b')}
        ORDER BY b.id DESC
      `);
      stmt.bind([tableId]);
      const bills = [];
      while (stmt.step()) {
        const row = stmt.getAsObject();
        const paid = Number(row.paid_amount || 0);
        const effective = Math.max(0, Number(row.grand_total || 0) - Number(row.returned_total || 0));
        row.remaining = Math.max(0, effective - paid);
        row.payment_state = paid >= effective - 0.001 ? 'paid' : paid > 0 ? 'partially_paid' : 'unpaid';
        bills.push(row);
      }
      stmt.free();
      return bills;
    } catch (e) {
      return [];
    }
  });

  // Pay-time discount — fixed ₹ only, cashier-level (no PIN). Mutates the
  // persisted bill BEFORE full settlement: discount_amount += X,
  // grand_total -= X. Cap is `remaining` so partially paid bills still work;
  // a discount may never zero the bill (use void for that).
  ipcMain.handle('billing:applyBillDiscount', (_, billId, amount, reason = null) => {
    const db = getDb();
    try {
      const amt = Number(amount);
      if (!Number.isFinite(amt) || amt <= 0) return { success: false, error: 'Enter a valid discount amount' };
      const voidCol = hasColumn(db, 'bills', 'is_voided') ? ', is_voided' : '';
      const bStmt = db.prepare(`SELECT id, bill_number, grand_total, discount_amount${voidCol} FROM bills WHERE id = ?`);
      bStmt.bind([billId]);
      const bill = bStmt.step() ? bStmt.getAsObject() : null;
      bStmt.free();
      if (!bill) return { success: false, error: 'Bill not found' };
      if (Number(bill.is_voided)) return { success: false, error: 'Bill is voided' };
      // Net collected = completed − refunded (refund rows ride the void and
      // the sales-return path) — same ledger maths getBill exposes.
      const pStmt = db.prepare(
        "SELECT COALESCE(SUM(CASE WHEN status = 'completed' THEN amount WHEN status = 'refunded' THEN -amount ELSE 0 END),0) AS s FROM payments WHERE bill_id = ?"
      );
      pStmt.bind([billId]);
      const paid = Math.max(0, pStmt.step() ? Number(pStmt.getAsObject().s || 0) : 0);
      pStmt.free();
      // Sales returns reduce what the customer owes — cap against the
      // effective total, matching getBill's authoritative remaining.
      // pre-v103 schemas lack sales_returns → 0.
      let returned = 0;
      try {
        const rStmt = db.prepare('SELECT COALESCE(SUM(grand_total),0) AS s FROM sales_returns WHERE bill_id = ?');
        rStmt.bind([billId]);
        returned = rStmt.step() ? Number(rStmt.getAsObject().s || 0) : 0;
        rStmt.free();
      } catch (_) { /* no sales_returns table */ }
      const effectiveTotal = Math.max(0, Number(bill.grand_total) - returned);
      if (paid >= effectiveTotal - 0.001) return { success: false, error: 'Bill already settled' };
      const remaining = effectiveTotal - paid;
      if (amt >= remaining) return { success: false, error: 'Discount must be less than the remaining balance' };

      const newDiscount = Number(bill.discount_amount || 0) + amt;
      const newTotal = Number(bill.grand_total) - amt;
      db.run('BEGIN TRANSACTION');
      try {
        // discount_value mirrors the cumulative ₹ discount (this channel is
        // fixed-amount only) so views reading discount_value stay consistent.
        const u = db.prepare("UPDATE bills SET discount_type = 'fixed', discount_value = ?, discount_amount = ?, grand_total = ? WHERE id = ?");
        u.run([newDiscount, newDiscount, newTotal, billId]);
        u.free();
        const actor = getActor();
        writeAudit(db, {
          actorId: actor?.id ?? null, actorName: actor?.name ?? null,
          action: 'bill_discount', entityType: 'bill', entityId: billId,
          entityLabel: bill.bill_number || `#${billId}`,
          detail: reason ? String(reason).slice(0, 200) : 'pay-time fixed discount', amount: amt,
        });
        db.run('COMMIT');
      } catch (txErr) { try { db.run('ROLLBACK'); } catch (_) {} throw txErr; }
      flushDbNow();
      emitChanged('service-changed', { scope: 'bills' });
      return { success: true, grand_total: newTotal, discount_amount: newDiscount, remaining: remaining - amt };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Regenerate-bill is a PosScreen cashier flow (ConfirmDialog, no PIN):
  // opts.regenerate skips the owner-PIN gate and force-voids so bills with
  // recorded payments refund them inside the same tx. Plain voids still PIN.
  ipcMain.handle('billing:cancelBill', (_, billId, opts = {}) => {
    const db = getDb();
    try {
      const gate = opts.regenerate === true
        ? { ok: true, owner: getActor() || { id: null, name: null } }
        : requireOwnerPin(db, opts.pin, 'bill_void');
      if (!gate.ok) return { success: false, error: gate.error, lockedFor: gate.lockedFor };
      // Phase 7: atomic cancellation — reverses every bill OUT movement
      // (restoring counter stock), cancels the order, and releases the table.
      // All stock mutation flows through BillingTransactionService ->
      // ReversalService -> StockService. No direct stock writes here.
      // Minimal row for the audit label — getBillData's customer/order
      // joins can fail on slimmer schemas; number + total is all we need.
      const bStmt = db.prepare('SELECT bill_number, grand_total FROM bills WHERE id=?');
      bStmt.bind([billId]);
      const billRow = bStmt.step() ? bStmt.getAsObject() : null;
      bStmt.free();
      const { BillingTransactionService } = require('../../services/commercial/BillingTransactionService');
      const billingTx = new BillingTransactionService(db);
      const result = billingTx.cancelBill(billId, {
        forceVoid: opts.regenerate === true,
        voidedBy: gate.owner.id,
        voidReason: opts.reason ? String(opts.reason).slice(0, 200) : 'regenerate bill'
      });

      writeAudit(db, {
        actorId: gate.owner.id, actorName: gate.owner.name,
        action: 'bill_void', entityType: 'bill', entityId: billId,
        entityLabel: billRow?.bill_number || `#${billId}`,
        detail: opts.reason ? String(opts.reason).slice(0, 200) : 'regenerate bill',
        amount: billRow?.grand_total,
      });
      flushDbNow(); // cancellation rewrites money — persist immediately
      emitChanged('tables-changed');
      emitChanged('service-changed', { scope: 'bills' });
      return { success: true, ...result };
    } catch (e) {
      return { success: false, error: e.message, code: e.code || null };
    }
  });

  // OWNER-ONLY settled-bill management — the only path that can void a bill
  // with recorded payments. PIN must match an active owner account (throttled
  // server-side); completed payments are refunded in-place inside the void tx,
  // voided_by/at/reason stamp the audit trail. reopen=true flips the order
  // back to 'open' so its lines can be corrected and re-billed — the "edit a
  // settled bill" path (in-place item mutation is deliberately unsupported).
  ipcMain.handle('billing:voidBill', (_, { billId, pin, reason = null, reopen = false } = {}) => {
    const db = getDb();
    const scope = 'bill_void';
    try {
      const lockedFor = pinThrottleCheck(scope);
      if (lockedFor > 0) {
        return { success: false, error: `Too many attempts. Try again in ${lockedFor}s`, lockedFor };
      }
      const owner = findOwnerByPin(db, pin);
      if (!owner) {
        pinThrottleFail(scope);
        return { success: false, error: 'Incorrect PIN' };
      }
      pinThrottleReset(scope);

      const { BillingTransactionService } = require('../../services/commercial/BillingTransactionService');
      const billingTx = new BillingTransactionService(db);
      const result = billingTx.cancelBill(billId, {
        forceVoid: true,
        voidedBy: owner.id,
        voidReason: reason ? String(reason).slice(0, 200) : null
      });

      const vbStmt = db.prepare('SELECT bill_number, grand_total FROM bills WHERE id=?');
      vbStmt.bind([billId]);
      const voidBillRow = vbStmt.step() ? vbStmt.getAsObject() : null;
      vbStmt.free();
      writeAudit(db, {
        actorId: owner.id, actorName: owner.name,
        action: 'bill_void', entityType: 'bill', entityId: billId,
        entityLabel: voidBillRow?.bill_number || `#${billId}`,
        detail: reason ? String(reason).slice(0, 200) : null,
        amount: voidBillRow?.grand_total,
      });

      if (reopen && result.orderId) {
        db.prepare("UPDATE orders SET status='open', updated_at=datetime('now','localtime') WHERE id=?").run([result.orderId]);
        const tq = db.prepare('SELECT table_id FROM orders WHERE id=?');
        tq.bind([result.orderId]);
        const orow = tq.step() ? tq.getAsObject() : null;
        tq.free();
        if (orow?.table_id) {
          db.prepare("UPDATE tables SET status='occupied' WHERE id=?").run([orow.table_id]);
        }
      }

      flushDbNow();
      emitChanged('tables-changed');
      emitChanged('service-changed', { scope: 'bills' });
      return { success: true, ...result };
    } catch (e) {
      return { success: false, error: e.message, code: e.code || null };
    }
  });

  // Un-void a bill — inverse of billing:voidBill for owner mistakes. Same
  // PIN gate + throttle + audit. cancelBill's synthetic 'refunded' rows are
  // cancelled and every bill movement is re-activated (stock re-deducted).
  ipcMain.handle('billing:unvoidBill', (_, { billId, pin, reason = null } = {}) => {
    const db = getDb();
    const scope = 'bill_unvoid';
    try {
      const lockedFor = pinThrottleCheck(scope);
      if (lockedFor > 0) {
        return { success: false, error: `Too many attempts. Try again in ${lockedFor}s`, lockedFor };
      }
      const owner = findOwnerByPin(db, pin);
      if (!owner) {
        pinThrottleFail(scope);
        return { success: false, error: 'Incorrect PIN' };
      }
      pinThrottleReset(scope);

      const { BillingTransactionService } = require('../../services/commercial/BillingTransactionService');
      const billingTx = new BillingTransactionService(db);
      const result = billingTx.unvoidBill(billId);

      const vbStmt = db.prepare('SELECT bill_number, grand_total FROM bills WHERE id=?');
      vbStmt.bind([billId]);
      const voidBillRow = vbStmt.step() ? vbStmt.getAsObject() : null;
      vbStmt.free();
      writeAudit(db, {
        actorId: owner.id, actorName: owner.name,
        action: 'bill_unvoid', entityType: 'bill', entityId: billId,
        entityLabel: voidBillRow?.bill_number || `#${billId}`,
        detail: reason ? String(reason).slice(0, 200) : null,
        amount: voidBillRow?.grand_total,
      });

      flushDbNow();
      emitChanged('tables-changed');
      emitChanged('service-changed', { scope: 'bills' });
      return { success: true, ...result };
    } catch (e) {
      return { success: false, error: e.message, code: e.code || null };
    }
  });

  // Sales return — credit-note against a settled bill. Owner-PIN gated like
  // bill_void (returns are money-out + stock-in): the service transaction
  // restores each line's own consumption movements, writes a 'refunded'
  // payment capped at net collected (Khata remainder reduces outstanding),
  // and caps cumulative returns per line on bill_items.returned_quantity.
  ipcMain.handle('billing:returnItems', (_, { billId, items, pin, reason = null, refundMethod = 'cash', idempotencyKey = null } = {}) => {
    const db = getDb();
    const scope = 'sales_return';
    try {
      const gate = requireOwnerPin(db, pin, scope);
      if (!gate.ok) return { success: false, error: gate.error, lockedFor: gate.lockedFor };

      const { BillingTransactionService } = require('../../services/commercial/BillingTransactionService');
      const billingTx = new BillingTransactionService(db);
      const result = billingTx.returnBillItems({
        billId, items,
        returnedBy: gate.owner.id,
        reason: reason ? String(reason).slice(0, 200) : null,
        refundMethod,
        idempotencyKey
      });

      const billRow = db.prepare('SELECT bill_number FROM bills WHERE id=?');
      billRow.bind([billId]);
      const billNum = billRow.step() ? billRow.getAsObject().bill_number : `#${billId}`;
      billRow.free();
      writeAudit(db, {
        actorId: gate.owner.id, actorName: gate.owner.name,
        action: 'sales_return', entityType: 'bill', entityId: billId,
        entityLabel: `${result.returnNumber} ← ${billNum}`,
        detail: reason ? String(reason).slice(0, 200) : null,
        amount: result.refundTotal,
      });

      flushDbNow(); // stock + money moved — persist now, not on the debounce
      emitChanged('service-changed', { scope: 'bills' });
      emitChanged('tables-changed');
      return { success: true, ...result };
    } catch (e) {
      return { success: false, error: e.message, code: e.code || null };
    }
  });

  // Credit-note trail for one bill (or a date range when billId is null) —
  // powers the Return modal's "already returned" state and the returns log.
  ipcMain.handle('billing:getReturns', (_, billId = null, dateFilter = null) => {
    const db = getDb();
    try {
      const rf = (dateFilter && typeof dateFilter === 'object') ? dateFilter : {};
      const where = billId
        ? 'WHERE r.bill_id = ?'
        : (rf.from || rf.to)
          ? 'WHERE date(r.created_at) BETWEEN date(?) AND date(?)'
          : '';
      const params = billId ? [billId] : (rf.from || rf.to) ? [rf.from || rf.to, rf.to || rf.from] : [];
      const stmt = db.prepare(`
        SELECT r.id, r.return_number, r.bill_id, r.order_id,
               r.subtotal, r.tax_reversal, r.grand_total, r.refund_method,
               r.reason, r.created_at,
               b.bill_number, u.name as returned_by_name
        FROM sales_returns r
        LEFT JOIN bills b ON r.bill_id = b.id
        LEFT JOIN users u ON r.returned_by = u.id
        ${where}
        ORDER BY r.id DESC
        LIMIT 200
      `);
      stmt.bind(params);
      const rows = [];
      while (stmt.step()) rows.push(stmt.getAsObject());
      stmt.free();
      for (const r of rows) {
        const iStmt = db.prepare('SELECT bill_item_id, item_name, quantity, unit_price, line_total FROM sales_return_items WHERE return_id = ?');
        iStmt.bind([r.id]);
        const items = [];
        while (iStmt.step()) items.push(iStmt.getAsObject());
        iStmt.free();
        r.items = items;
      }
      return rows;
    } catch (e) {
      return [];
    }
  });

  // On-screen UPI QR for the pay modal. Returns the QR data-URL built from the
  // authoritative bill (grand_total + bill_number) and the configured merchant
  // UPI ID. DISPLAY-ONLY — records nothing and never marks the bill paid.
  ipcMain.handle('billing:getUpiQr', async (_, billId, amount = null) => {
    const db = getDb();
    try {
      const bill = getBillData(db, billId);
      if (!bill) return { success: false, error: 'Bill not found' };
      if (!bill.upi_id) return { success: false, error: 'UPI ID not configured', code: 'UPI_NOT_CONFIGURED' };
      // amount = the payment being requested (defaults to full grand_total).
      // For a partial UPI payment the QR must encode that amount, not the
      // original bill total.
      const reqAmount = (amount != null && Number.isFinite(Number(amount)) && Number(amount) > 0)
        ? Number(amount)
        : Number(bill.grand_total);
      const upiUrl = buildUpiUrl(bill, reqAmount);
      const dataUrl = await buildUpiQrDataUrl(bill, reqAmount);
      if (!dataUrl) return { success: false, error: 'QR generation failed' };
      return {
        success: true,
        dataUrl,
        upiUrl,
        amount: reqAmount,
        billNumber: bill.bill_number,
        upiId: bill.upi_id,
        payeeName: bill.upi_payee_name || bill.restaurant_name || '',
      };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // Khata statement PDF — a dedicated A4 statement (NOT the bill receipt).
  // Data comes from the same customer-history query the UI uses; outstanding
  // is derived (grand_total − completed payments), never stored.
  ipcMain.handle('billing:khataStatementToPDF', async (event, customerId) => {
    const db = getDb();
    try {
      const customer = db.prepare(
        `SELECT c.id, c.name, c.phone, c.address, c.group_id, g.name as group_name
         FROM customers c LEFT JOIN customer_groups g ON c.group_id = g.id
         WHERE c.id = ?`
      );
      customer.bind([customerId]);
      const cust = customer.step() ? customer.getAsObject() : null;
      customer.free();
      if (!cust) return { success: false, error: 'Customer not found' };

      const billsStmt = db.prepare(
        `SELECT b.id, b.bill_number, b.grand_total, b.paid_at, b.khata_status,
                COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.bill_id = b.id AND p.status = 'completed'), 0) as collected
         FROM bills b
         WHERE b.customer_id = ? ${visClause(db, 'bills', 'b')}
         ORDER BY b.paid_at DESC`
      );
      billsStmt.bind([customerId]);
      const bills = [];
      while (billsStmt.step()) {
        const r = billsStmt.getAsObject();
        r.outstanding = Math.max(0, Number(r.grand_total) - Number(r.collected));
        bills.push(r);
      }
      billsStmt.free();

      const setting = (key) => {
        const s = db.prepare('SELECT value FROM settings WHERE key = ?');
        s.bind([key]); s.step();
        const v = s.getAsObject()?.value || '';
        s.free(); return v;
      };
      const business = {
        name: setting('restaurant_name') || 'HotelBarDost Bar & Restaurant',
        address: setting('restaurant_address'),
        phone: setting('restaurant_phone'),
      };

      const html = buildKhataStatementHTML(cust, bills, business);

      const { BrowserWindow, dialog } = require('electron');
      const win = BrowserWindow.fromWebContents(event.sender) || BrowserWindow.getAllWindows()[0];
      let pdfWin = null;
      try {
        pdfWin = new BrowserWindow({
          width: 800, height: 1100, show: false,
          webPreferences: { nodeIntegration: false, contextIsolation: true }
        });
        await pdfWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
        const pdfData = await pdfWin.webContents.printToPDF({
          printBackground: true,
          pageSize: 'A4',
          margins: { marginType: 'custom', top: 0.4, bottom: 0.4, left: 0.5, right: 0.5 }
        });
        pdfWin.close(); pdfWin = null;

        const safeName = String(cust.name || customerId).replace(/[^A-Za-z0-9_-]/g, '_');
        const { canceled, filePath } = await dialog.showSaveDialog(win, {
          title: 'Save Khata Statement',
          defaultPath: `HotelBarDost_Khata_${safeName}.pdf`,
          filters: [{ name: 'PDF', extensions: ['pdf'] }]
        });
        if (canceled || !filePath) return { success: false, cancelled: true };

        require('fs').writeFileSync(filePath, pdfData);
        if (win && !win.isDestroyed()) win.focus();
        return { success: true, filePath };
      } catch (err) {
        if (pdfWin) { try { pdfWin.close() } catch (_) {} }
        if (win && !win.isDestroyed()) win.focus();
        return { success: false, error: err.message };
      }
    } catch (e) {
      return { success: false, error: e.message };
    }
  });
}

function getBillData(db, billId) {
  const billStmt = db.prepare(`
    SELECT      b.*,
      o.notes as order_notes,
      o.order_type,
      o.created_at as order_started_at,
      COALESCE(b.customer_name, o.customer_name) as customer_name,
      COALESCE(b.customer_phone, o.customer_phone) as customer_phone,
      b.customer_address,
      COALESCE(b.table_label, t.table_number) as table_number, t.floor_name,
      u.name as cashier_name,
      ${hasColumn(db, 'orders', 'served_by') ? 'w.name' : 'NULL'} as waiter_name,
      rs.value as restaurant_name,
      ra.value as restaurant_address,
      rp.value as restaurant_phone,
      rg.value as restaurant_gstin,
      rl.value as restaurant_license,
      rlogo.value as restaurant_logo,
      rupi.value as upi_id,
      rpn.value as upi_payee_name
    FROM bills b
    LEFT JOIN orders o ON b.order_id = o.id
    LEFT JOIN tables t ON o.table_id = t.id
    LEFT JOIN users u ON b.created_by = u.id
    ${hasColumn(db, 'orders', 'served_by') ? 'LEFT JOIN users w ON w.id = o.served_by' : ''}
    LEFT JOIN settings rs ON rs.key='restaurant_name'
    LEFT JOIN settings ra ON ra.key='restaurant_address'
    LEFT JOIN settings rp ON rp.key='restaurant_phone'
    LEFT JOIN settings rg ON rg.key='restaurant_gstin'
    LEFT JOIN settings rl ON rl.key='license_number'
    LEFT JOIN settings rlogo ON rlogo.key='last_restaurant_logo'
    LEFT JOIN settings rupi ON rupi.key='upi_id'
    LEFT JOIN settings rpn ON rpn.key='upi_payee_name'
    WHERE b.id = ? ${visClause(db, 'bills', 'b')}
  `);
  billStmt.bind([billId]);
  billStmt.step();
  const bill = billStmt.getAsObject();
  billStmt.free();

  if (!bill) return null;

  const itemsStmt = db.prepare(`
    SELECT oi.item_name, oi.quantity,
      oi.unit_price,
      (oi.quantity * oi.unit_price) as total
      ${hasColumn(db, 'order_items', 'price_overridden') ? ', oi.original_price, oi.price_overridden' : ''}
    FROM order_items oi
    WHERE oi.order_id = ?
    ORDER BY oi.id
  `);
  itemsStmt.bind([bill.order_id]);
  const items = [];
  while (itemsStmt.step()) {
    items.push(itemsStmt.getAsObject());
  }
  itemsStmt.free();
  bill.items = items;

  // Payments ledger — lets the receipt show the real split breakdown
  // (UPI ₹1,500 / Cash ₹1,370) instead of a single stamped method.
  const payStmt = db.prepare(
    `SELECT amount, method, status FROM payments WHERE bill_id = ? ORDER BY id`
  );
  payStmt.bind([billId]);
  const payments = [];
  while (payStmt.step()) {
    payments.push(payStmt.getAsObject());
  }
  payStmt.free();
  bill.payments = payments;

  return bill;
}

// Helper to build receipt HTML string — premium thermal layout. Three-level
// emphasis ladder (store name > headers/totals > body/footer), sans-mono font,
// consistent label colons, thin solid dividers with one thick rule before the
// footer, ₹ prefix on Net Amount only, QR on every bill when UPI is configured.
function buildReceiptHTML(bill, paperSize, fontSize = 'medium', footerText = '', upiQrDataUrl = null) {
  const widthMm = paperSize === '58mm' ? 52 : 72;
  const pageSizeMm = paperSize === '58mm' ? '58mm' : '80mm';
  const fontSizeMap = {
    'small': paperSize === '58mm' ? '8px' : '9px',
    'medium': paperSize === '58mm' ? '10px' : '11px',
    'large': paperSize === '58mm' ? '12px' : '13px'
  };
  const baseFontSize = fontSizeMap[fontSize] || fontSizeMap['medium'];
  const customFooter = footerText.trim() || 'THANK YOU, VISIT AGAIN....!';

  const fmtD = (v) => {
    if (!v) return '';
    const d = new Date(String(v).replace(' ', 'T'));
    if (isNaN(d)) return '';
    return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
  };
  const fmtT = (v) => {
    if (!v) return '';
    const d = new Date(String(v).replace(' ', 'T'));
    if (isNaN(d)) return '';
    let h = d.getHours(); const ap = h >= 12 ? 'pm' : 'am'; h = h % 12 || 12;
    return `${h}:${String(d.getMinutes()).padStart(2, '0')} ${ap}`;
  };
  const outTime = bill.paid_at || bill.created_at;
  const methodLabel = (bill.payments || []).filter(p => p.status === 'completed').length > 1
    ? (bill.payments || []).filter(p => p.status === 'completed').map(p => String(p.method).toUpperCase()).join('+')
    : String(bill.payment_method || '').toUpperCase();
  // Left/right cells are independent lists zipped by index — empty values
  // (no cust name) collapse instead of printing a bare label.
  const metaLefts = [
    (bill.customer_name || bill.khata_customer_name)
      ? `Cust Name: ${bill.customer_name || bill.khata_customer_name}` : '',
    `Table No: ${bill.table_number || (bill.order_type === 'delivery' ? 'DELIVERY' : 'TAKEAWAY')}`,
    `Wt Name: ${bill.cashier_name || 'Staff'}`,
    `Mode: ${methodLabel}`,
  ];
  // Short IN:/OUT: labels — 'I' in 'IN TIME' rasterized thin on thermal heads.
  const metaRights = [
    `Bill No: ${bill.bill_number}`,
    `DATE: ${fmtD(outTime)}`,
    `IN: ${fmtT(bill.order_started_at)}`,
    `OUT: ${fmtT(outTime)}`,
  ];
  const metaRows = [];
  {
    const L = metaLefts.filter(Boolean);
    const n = Math.max(L.length, metaRights.length);
    for (let i = 0; i < n; i++) metaRows.push([L[i] || '', metaRights[i] || '']);
  }

  // Override markers are an internal audit signal only — the paper bill
  // never exposes them. Customer sees the charged rate and final amounts.
  const itemRows = (bill.items || []).map(item => {
    return `
    <tr>
      <td style="text-align:left;padding:2px 2px 0 0;vertical-align:top;word-break:break-word">${item.item_name}</td>
      <td style="text-align:center;padding:2px 2px;vertical-align:top;width:12%">${item.quantity}</td>
      <td style="text-align:right;padding:2px 2px;vertical-align:top;width:20%;white-space:nowrap">${Number(item.unit_price).toFixed(0)}</td>
      <td style="text-align:right;padding:2px 0;vertical-align:top;width:24%">${Number(item.total).toFixed(0)}</td>
    </tr>`;
  }).join('');
  const totalQty = (bill.items || []).reduce((s, i) => s + Number(i.quantity || 0), 0);
  // "Total Amount" = gross before discount; Charge is a fixed placeholder row
  // (0.00) so the block shape never changes.
  const grossTotal = Number(bill.subtotal || 0) + Number(bill.food_gst_amount || 0) + Number(bill.liquor_excise_amount || 0);
  const totalAmount = grossTotal > 0 ? grossTotal : Number(bill.grand_total || 0) + Number(bill.discount_amount || 0);

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  @page { size: ${pageSizeMm} auto; margin: 0; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    font-family: 'Consolas', 'Lucida Console', 'Courier New', monospace;
    font-weight: 400;
    font-size: ${baseFontSize};
    width: ${widthMm}mm;
    margin: 0 auto;
    padding: 2mm 2mm 2mm 3mm;
    color: #000;
    background: #fff;
    line-height: 1.4;
  }
  .center { text-align: center; }
  .name { font-size: calc(${baseFontSize} + 4px); font-weight: 700;
          letter-spacing: 1px; text-transform: uppercase; margin-bottom: 1px; }
  .quiet { font-size: calc(${baseFontSize} - 1px); }
  .line { border-top: 1px solid #000; margin: 4px 0; }
  .line-thick { border-top: 2px solid #000; margin: 5px 0; }
  table { width: 100%; border-collapse: collapse; font-size: ${baseFontSize}; }
  .meta td { vertical-align: top; padding: 1px 0; }
  .meta .l { width: 52%; }
  /* Right col hugs the paper edge and never wraps — 'Out TIME:' used to
     wrap mid-word and clip off the cell on narrow rolls. */
  .meta .r { width: 48%; text-align: right; white-space: nowrap; }
  .tot td { padding: 1px 0; }
  .tot .lbl { font-weight: 700; }
  .tot .amt { text-align: right; white-space: nowrap; }
  /* Grand total: boxed + capped bump — dominant but never crowds the width.
     58mm rolls get a smaller bump so the row can't overflow. */
  .net { font-size: calc(${baseFontSize} + ${paperSize === '58mm' ? '4px' : '6px'});
         font-weight: 900; line-height: 1.3; letter-spacing: 0.5px; }
  .grand-total td { border-top: 2px solid #000; border-bottom: 2px solid #000;
                    padding: 4px 0; }
  .powered { font-weight: 400; font-size: calc(${baseFontSize} - 2px); }
</style>
</head>
<body>

${bill.restaurant_logo
  ? `<div class="center" style="font-size:32px;margin-bottom:4px">${bill.restaurant_logo}</div>` : ''}
<div class="center name">${bill.restaurant_name || 'HotelBarDost Bar & Restaurant'}</div>
${bill.restaurant_address ? `<div class="center">${bill.restaurant_address}</div>` : ''}
${bill.restaurant_phone ? `<div class="center">${bill.restaurant_phone}</div>` : ''}
${bill.restaurant_gstin ? `<div class="center quiet">GSTIN: ${bill.restaurant_gstin}</div>` : ''}
${bill.restaurant_license ? `<div class="center quiet">Lic: ${bill.restaurant_license}</div>` : ''}

<div class="line"></div>

<table class="meta">
  ${metaRows.map(([l, r]) => `
    <tr>
      <td class="l">${escHtml(l)}</td>
      <td class="r">${escHtml(r)}</td>
    </tr>`).join('')}
</table>

<div class="line"></div>

<table>
  <thead>
    <tr style="font-weight:700">
      <th style="text-align:left;padding:1px 0">PRODUCT NAME</th>
      <th style="text-align:center;padding:1px 2px;width:12%">QTY</th>
      <th style="text-align:right;padding:1px 2px;width:20%">RATE</th>
      <th style="text-align:right;padding:1px 0;width:24%">AMT</th>
    </tr>
  </thead>
  <tbody>
    ${itemRows}
    <tr>
      <td style="border-top:1px solid #000;padding-top:2px;font-weight:700">TOT QTY</td>
      <td style="text-align:center;border-top:1px solid #000;padding-top:2px;font-weight:700">${totalQty}</td>
      <td style="border-top:1px solid #000"></td>
      <td style="border-top:1px solid #000"></td>
    </tr>
  </tbody>
</table>

<div class="line"></div>

<table class="tot">
  <tr><td class="lbl">Total Amount</td><td class="amt">${totalAmount.toFixed(2)}</td></tr>
  ${Number(bill.discount_amount) > 0
    ? `<tr><td class="lbl">Discount</td><td class="amt">${Number(bill.discount_amount).toFixed(2)}</td></tr>` : ''}
  <tr class="grand-total"><td class="lbl net">GRAND TOTAL</td><td class="amt net">₹${Number(bill.grand_total).toFixed(2)}</td></tr>
</table>

${(() => {
  const pays = (bill.payments || []).filter(p => p.status === 'completed');
  if (pays.length > 1) {
    const paidSum = pays.reduce((s, p) => s + Number(p.amount || 0), 0);
    const balance = Number(bill.grand_total) - paidSum;
    return pays.map(p => `
<table class="tot"><tr><td>${String(p.method).toUpperCase()}</td><td class="amt">${Number(p.amount).toFixed(2)}</td></tr></table>`).join('') + (balance > 0.001 ? `
<table class="tot"><tr><td class="lbl">Balance Due</td><td class="amt">₹${balance.toFixed(2)}</td></tr></table>` : '');
  }
  return '';
})()}

<div class="line-thick"></div>

<div class="center" style="margin:3px 0">
  ${customFooter.split('\n').map(line => `<div>${escHtml(line)}</div>`).join('')}
</div>

${upiQrDataUrl
  ? `<div style="display:flex;align-items:center;gap:6mm;margin:3px 0">
       <img src="${escHtml(upiQrDataUrl)}" style="width:${paperSize === '58mm' ? '22mm' : '30mm'};height:${paperSize === '58mm' ? '22mm' : '30mm'}" />
       <div>
         <div style="font-weight:700">SCAN &amp; PAY</div>
         <div class="quiet">${bill.upi_id || ''}</div>
       </div>
     </div>` : ''}

<div class="center powered">Powered by HotelBarDost</div>

</body>
</html>`;
}

// Escape user-supplied text for safe interpolation into statement HTML.
function escHtml(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Dedicated Khata statement renderer — A4, NOT the thermal bill receipt.
// bills[] rows carry {bill_number, paid_at, grand_total, collected, outstanding}.
function buildKhataStatementHTML(customer, bills, business) {
  const fmt = (n) => `₹${Number(n || 0).toFixed(2)}`;
  const fmtDate = (v) => {
    if (!v) return '—';
    const d = new Date(String(v).replace(' ', 'T'));
    return isNaN(d) ? String(v).slice(0, 10) : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  };
  const totalOutstanding = bills.reduce((s, b) => s + Number(b.outstanding || 0), 0);
  const statementDate = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

  const rows = bills.map(b => `
    <tr>
      <td>${escHtml(b.bill_number || `#${b.id}`)}</td>
      <td>${fmtDate(b.paid_at)}</td>
      <td class="num">${fmt(b.grand_total)}</td>
      <td class="num">${fmt(b.collected)}</td>
      <td class="num due">${fmt(b.outstanding)}</td>
    </tr>`).join('');

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  @page { size: A4; margin: 0; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif;
    color: #111; background: #fff; padding: 24px 28px; font-size: 12px; line-height: 1.4;
  }
  .biz { text-align: center; margin-bottom: 4px; }
  .biz .name { font-size: 18px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.5px; }
  .biz .sub { font-size: 11px; color: #444; }
  .title { text-align: center; font-size: 13px; font-weight: 700; letter-spacing: 2px;
           text-transform: uppercase; margin: 14px 0 10px; }
  .meta { display: flex; justify-content: space-between; gap: 24px; margin-bottom: 14px; }
  .meta .col { flex: 1; }
  .meta .lbl { font-size: 10px; text-transform: uppercase; letter-spacing: 0.5px; color: #777; }
  .meta .val { font-size: 12px; font-weight: 600; }
  table { width: 100%; border-collapse: collapse; margin-top: 6px; }
  th, td { border-bottom: 1px solid #ddd; padding: 6px 8px; text-align: left; font-size: 11.5px; }
  th { background: #f3f3f3; font-size: 10px; text-transform: uppercase; letter-spacing: 0.5px; color: #555; }
  td.num, th.num { text-align: right; }
  td.due { font-weight: 700; }
  .total { margin-top: 12px; text-align: right; font-size: 14px; font-weight: 800; }
  .foot { margin-top: 26px; font-size: 10px; color: #777; text-align: center; }
</style>
</head>
<body>
  <div class="biz">
    <div class="name">${escHtml(business.name)}</div>
    ${business.address ? `<div class="sub">${escHtml(business.address)}</div>` : ''}
    ${business.phone ? `<div class="sub">${escHtml(business.phone)}</div>` : ''}
  </div>
  <div class="title">Khata Statement</div>
  <div class="meta">
    <div class="col">
      <div class="lbl">Customer</div>
      <div class="val">${escHtml(customer.name)}</div>
      ${customer.phone ? `<div class="sub">${escHtml(customer.phone)}</div>` : ''}
      ${customer.address ? `<div class="sub">${escHtml(customer.address)}</div>` : ''}
    </div>
    <div class="col">
      <div class="lbl">Group</div>
      <div class="val">${escHtml(customer.group_name || '—')}</div>
    </div>
    <div class="col" style="text-align:right">
      <div class="lbl">Statement Date</div>
      <div class="val">${statementDate}</div>
    </div>
  </div>
  <table>
    <thead>
      <tr><th>Bill</th><th>Date</th><th class="num">Amount</th><th class="num">Paid</th><th class="num">Due</th></tr>
    </thead>
    <tbody>
      ${rows || '<tr><td colspan="5" style="text-align:center;color:#777">No bills</td></tr>'}
    </tbody>
  </table>
  <div class="total">Total Outstanding: ${fmt(totalOutstanding)}</div>
  <div class="foot">Generated by HotelBarDost · This is a statement of pending credit (Khata), not a tax invoice.</div>
</body>
</html>`;
}

module.exports = { registerBillingHandlers };
