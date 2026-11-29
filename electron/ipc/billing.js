// electron/ipc/billing.js
const { ipcMain } = require('electron');
const { getDb, saveDb, flushDbNow } = require('../../database/db');
const { buildUpiUrl, buildUpiQrDataUrl } = require('../utils/upi');
const { isVirtualPrinter, resolvePrintTarget } = require('../utils/silentPrint');
const { buildReceiptHTML, printThermalHtml, receiptSettings } = require('../utils/receiptPrint');
const { previewHtml, htmlToPdfBuffer } = require('../utils/docExport');

// Remote callers pass __hbdOutput and get HTML or file bytes back — the host
// can't show dialogs/previews for a LAN client.
const fileOut = (buf, fileName, mime) => ({ success: true, fileOut: { b64: Buffer.from(buf).toString('base64'), fileName, mime } });
const { visClause, hasColumn } = require('../utils/ledger');
const cloudApprovals = require('../cloud/approvals');
const { pinThrottleCheck, pinThrottleFail, pinThrottleReset, findOwnerByPin, requireOwnerPin, requireTxnPin } = require('../utils/pinGuard');
const { writeAudit } = require('../utils/audit');
const { getActor } = require('../utils/session');
const { emitChanged } = require('../utils/events');
const { deniedFor, permGate } = require('../utils/guard');
const { bumpOrderRevision } = require('../utils/orderRev');
const LodgingLink = require('../lodging-link');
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

/**
 * Void hook (PRD §10.3 touchpoint 2): a bill settled to 'room' has its money
 * on the lodging folio — cancelBill's synthetic 'refunded' rows only clear
 * the POS ledger. Reverse the posting FIRST so a void can never leave the
 * guest charged on a cancelled bill. Terminal states (nothing posted /
 * already reversed / withdrawn) are safe to proceed through; a lodging PC
 * that can't confirm the reversal BLOCKS the void — never silently settle
 * both sides.
 */
async function reverseRoomChargeIfAny(db, billId, reason) {
  const st = db.prepare(`SELECT id FROM payments WHERE bill_id = ? AND method = 'room' AND status = 'completed'`);
  st.bind([billId]);
  const hasRoom = st.step();
  st.free();
  if (!hasRoom) return { ok: true };
  try {
    await LodgingLink.call('lodging:reversePosCharge', [`bills:${billId}`, reason ? String(reason).slice(0, 200) : 'Bill voided in POS']);
    return { ok: true };
  } catch (e) {
    try {
      const p = await LodgingLink.call('lodging:getPostingStatus', [`bills:${billId}`]);
      if (!p || ['reversed', 'withdrawn'].includes(p.status)) return { ok: true }; // already terminal
    } catch (_) { /* status probe failed — same unreachable path */ }
    return { ok: false, code: e.code || 'LOD_REVERSE_FAILED', error: `Could not reverse the room charge: ${e.message}` };
  }
}

function registerBillingHandlers() {
  // Debug logging handler for frontend
  ipcMain.handle('debug:log', (_, message) => {
    // console.log('[FRONTEND DEBUG]', message);
  });

  ipcMain.handle('billing:generateBill', async (event, data, print = true) => {
    const deny = deniedFor('billing:generateBill');
    if (deny) return deny;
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
      let printJob = null
      if (print) {
        try {
          if (event && event.__lan) {
            // LAN client asked — the receipt belongs on THAT pc's printer.
            // Render the job and let the client's preload relay it to
            // client:printHtml; the host's printer is not the till.
            const job = await buildBillPrintJob(db, result.billId)
            printJob = { html: job.html, paperSize: job.paperSize, copies: job.copies }
            printResult = { remote: true }
          } else {
            printResult = await printBillInternal(db, result.billId)
          }
        } catch (printError) {
          console.error('Print error in generateBill:', printError)
          // Don't fail billing if print fails
        }
      }

      // Unbilled bar-queue check — items sent to the bar but no longer on
      // the order (removed after send, or sent on a stale cart) still pour
      // stock at bar:create and never reach a bill line. Surfaced as a soft
      // warning, never a block: the bill the operator asked for is the truth.
      let unservedBarItems = [];
      try {
        if (result.orderId) {
          const u = db.prepare(`
            SELECT bi.item_name, bi.quantity
            FROM bar_order_items bi
            JOIN bar_orders bo ON bo.id = bi.bar_order_id
            WHERE bo.order_id = ?
              AND bi.menu_item_id IS NOT NULL
              AND NOT EXISTS (
                SELECT 1 FROM order_items oi
                WHERE oi.order_id = bo.order_id AND oi.menu_item_id = bi.menu_item_id
              )
          `);
          u.bind([result.orderId]);
          while (u.step()) unservedBarItems.push(u.getAsObject());
          u.free();
        }
      } catch (_) { /* pre-ticket schema — warning only */ }

      return {
        success: true,
        billId: result.billId,
        billNumber: result.billNumber,
        orderId: result.orderId,
        lowCounterWarning: false,
        lowCounterItems: [],
        unservedBarItems,
        printResult,
        printJob,
      }

    } catch (e) {
      console.error('generateBill error:', e)
      return { success: false, error: e.message }
    }
  })

  // Renders a bill into a print job {html, paperSize, printerName, copies}.
  // Shared by the host print path and the LAN relay (the client gets the
  // html; printerName is stripped — the client resolves its own device).
  async function buildBillPrintJob(db, billId) {
    const bill = getBillData(db, billId)
    if (!bill) throw new Error('Bill not found')

    const opts = receiptSettings(db)

    // UPI QR on every receipt when a UPI ID is configured — cash customers
    // can scan-pay too (matches client's old Sahee bills). Best-effort.
    const upiQrDataUrl = bill.upi_id ? await buildUpiQrDataUrl(bill) : null;

    const html = buildReceiptHTML(bill, { ...opts, upiQrDataUrl })
    return {
      html,
      paperSize: opts.paperSize,
      printerName: opts.printerName,
      copies: opts.copies,
    }
  }

  // Internal print function (shared with printBill handler).
  // Pure presentation — reads the bill, renders the configured layout, prints.
  async function printBillInternal(db, billId) {
    const job = await buildBillPrintJob(db, billId)
    return printThermalHtml(job.html, {
      paperSize: job.paperSize,
      printerName: job.printerName,
      copies: job.copies,
    })
  }

  ipcMain.handle('billing:completePayment', (_, billId, paymentMethod, khataCustomerName = null, khataCustomerId = null, amount = null, idempotencyKey = null) => {
    const deny = deniedFor('billing:completePayment');
    if (deny) return deny;
    // 'room' must never settle here — settling without lodging:postPosCharge
    // first would mark the bill paid while the folio is never charged.
    if (paymentMethod === 'room') {
      return { success: false, code: 'ROOM_VIA_LODGING', error: 'Use Charge to Room — it posts to the room folio first.' };
    }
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
        ${hasColumn(db, 'bills', 'replaces_bill_id') ? 'rb.bill_number' : 'NULL'} as replaces_bill_number,
        ${hasColumn(db, 'bills', 'replaces_bill_id') ? 'nb.bill_number' : 'NULL'} as replaced_by_number,
        rs.value as restaurant_name,
        ra.value as restaurant_address,
        rp.value as restaurant_phone,
        rg.value as restaurant_gstin
      FROM bills b
      LEFT JOIN orders o ON b.order_id = o.id
      LEFT JOIN tables t ON o.table_id = t.id
      LEFT JOIN users u ON b.created_by = u.id
      ${hasColumn(db, 'bills', 'replaces_bill_id') ? 'LEFT JOIN bills rb ON rb.id = b.replaces_bill_id' : ''}
      ${hasColumn(db, 'bills', 'replaces_bill_id') ? 'LEFT JOIN bills nb ON nb.replaces_bill_id = b.id AND COALESCE(nb.is_voided,0) = 0' : ''}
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
    const poolLabels = billPoolLabel(db, bills.map(b => b.id));
    for (const b of bills) b.pool = poolLabels.get(b.id) || null;
    return bills;
  });

  ipcMain.handle('billing:getByDateRange', (_, startDate, endDate) => {
    const db = getDb();
    const stmt = db.prepare(`
      SELECT b.*, COALESCE(b.table_label, t.table_number) as table_number, t.floor_name
      FROM bills b
      LEFT JOIN orders o ON b.order_id = o.id
      LEFT JOIN tables t ON o.table_id = t.id
      WHERE (
        date(COALESCE(b.paid_at, b.billed_at)) BETWEEN date(?) AND date(?)
        OR (b.khata_status = 'collected' AND date(b.collected_at) BETWEEN date(?) AND date(?))
      ) ${visClause(db, 'bills', 'b')}
      ORDER BY COALESCE(b.paid_at, b.billed_at) DESC
    `);
    stmt.bind([startDate, endDate, startDate, endDate]);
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
  ipcMain.handle('billing:updatePaymentMethod', (_, billId, newMethod, correctedBy = null, reason = '', pin = null) => {
    const deny = permGate('billing:updatePaymentMethod', pin);
    if (deny) return deny;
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

      // corrected_by is the audit trail — take it from the signed-in actor,
      // not the client arg (a renderer could otherwise attribute the edit to
      // anyone). The arg stays only as an unsigned-in fallback.
      const actor = getActor();
      const corrBy = actor && actor.id != null ? actor.id : correctedBy;

      db.run('BEGIN TRANSACTION');
      try {
        const u1 = db.prepare('UPDATE bills SET payment_method = ? WHERE id = ?');
        u1.run([m, billId]); u1.free();
        const u2 = db.prepare(`UPDATE payments SET method = ? WHERE bill_id = ? ${payStatus}`);
        u2.run([m, billId]); u2.free();
        const u3 = db.prepare(
          'INSERT INTO payment_corrections (bill_id, old_method, new_method, amount, corrected_by, reason) VALUES (?,?,?,?,?,?)'
        );
        u3.run([billId, bill.payment_method, m, bill.grand_total, corrBy, String(reason || '').trim()]);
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
          THEN grand_total
            - COALESCE((SELECT SUM(p.amount) FROM payments p
              WHERE p.bill_id = bills.id AND p.status = 'completed'), 0)
            - COALESCE((SELECT SUM(r.grand_total) FROM sales_returns r
              WHERE r.bill_id = bills.id), 0)
          ELSE 0 END), 0) as khata_amount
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

    // §10.3 — 'room' payments are folio money, not drawer money: expose them
    // as their own line so EOD/drawer math never counts them as collected.
    const room = db.prepare(`
      SELECT COALESCE(SUM(
        CASE WHEN p.status = 'refunded' THEN -p.amount ELSE p.amount END
      ), 0) as room_amount
      FROM payments p
      JOIN bills b ON p.bill_id = b.id
      WHERE p.method = 'room' AND p.status IN ('completed', 'refunded')
        AND date(p.created_at) = date('now', 'localtime')
        AND COALESCE(b.is_voided, 0) = 0 ${visClause(db, 'bills', 'b')}
    `);
    room.step();
    const roomResult = room.getAsObject();
    room.free();

    return {
      bill_count: totalResult?.bill_count || 0,
      total_amount: totalResult?.total_amount || 0,
      khata_amount: totalResult?.khata_amount || 0,
      cash_amount: cashResult?.cash_amount || 0,
      room_amount: roomResult?.room_amount || 0,
    };
  });

  ipcMain.handle('billing:getTableKhata', (_, tableId) => {
    try {
      const db = getDb();
      const resultStmt = db.prepare(`
        SELECT
          COUNT(*) as pendingCount,
          COALESCE(SUM(b.grand_total
            - COALESCE((SELECT SUM(p.amount) FROM payments p
              WHERE p.bill_id = b.id AND p.status = 'completed'), 0)
            - COALESCE((SELECT SUM(r.grand_total) FROM sales_returns r
              WHERE r.bill_id = b.id), 0)), 0) as totalPending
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
    const deny = deniedFor('billing:printBill');
    if (deny) return deny;
    const db = getDb();

    // LAN caller → the print belongs on THAT pc's printer: return rendered
    // HTML and preload relays it to client:printHtml (electron/lan/
    // clientPrint.js). The host printer name is stripped — the client
    // resolves its own configured device.
    if (event && event.__lan) {
      try {
        const job = await buildBillPrintJob(db, billId);
        return { success: true, printJob: { html: job.html, paperSize: job.paperSize, copies: job.copies } };
      } catch (e) {
        return { success: false, error: e.message };
      }
    }

    // Get full bill data
    const bill = getBillData(db, billId);
    if (!bill) return { success: false, error: 'Bill not found' };

    try {
      const opts = receiptSettings(db);
      // UPI QR on every bill when a UPI ID is configured.
      const upiQrDataUrl = bill.upi_id ? await buildUpiQrDataUrl(bill) : null;
      const receiptHTML = buildReceiptHTML(bill, { ...opts, upiQrDataUrl });
      return await printThermalHtml(receiptHTML, {
        paperSize: opts.paperSize,
        printerName: opts.printerName,
        copies: opts.copies,
      });
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // On-screen receipt preview (Settings → Receipt Layout). Renders the newest
  // real bill through the CURRENT configured layout — or a marked sample bill
  // on a fresh install — into a floating preview window. Zero writes.
  ipcMain.handle('billing:previewReceipt', async (event, layoutOverride, out) => {
    const db = getDb();
    try {
      const opts = receiptSettings(db);
      if (layoutOverride && typeof layoutOverride === 'object' && layoutOverride.__hbdOutput) {
        out = layoutOverride; // marker arrived in the first arg slot
        layoutOverride = null;
      }
      if (layoutOverride) opts.layout = String(layoutOverride);

      let bill = null;
      let sample = false;
      const lb = db.prepare('SELECT id FROM bills WHERE is_voided=0 ORDER BY id DESC LIMIT 1');
      lb.step();
      const lastId = lb.getAsObject()?.id;
      lb.free();
      if (lastId) bill = getBillData(db, lastId);
      if (!bill) { bill = buildSampleBill(db); sample = true; }

      const upiQrDataUrl = bill.upi_id ? await buildUpiQrDataUrl(bill) : null;
      let html = buildReceiptHTML(bill, { ...opts, upiQrDataUrl });
      if (sample) {
        html = html.replace('<body>', '<body><div style="text-align:center;font-weight:700;border:1px dashed #000;margin:1mm 0">— SAMPLE PREVIEW —</div>');
      }
      if (event.__lan) {
        const mode = out && out.__hbdOutput;
        if (mode === 'html') return { success: true, printable: true, html };
        if (mode === 'data') {
          const buf = await htmlToPdfBuffer(html);
          return fileOut(buf, 'receipt-preview.pdf', 'application/pdf');
        }
        return { success: false, error: 'Remote clients must pass an output mode' };
      }
      return await previewHtml(html, {
        pageWidth: opts.paperSize === '58mm' ? '58mm' : '80mm',
        title: `Receipt Preview — ${opts.layout}`,
      });
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // Generate a shareable PDF of the bill. Reuses buildReceiptHTML — the single
  // receipt renderer — so the PDF matches the printed receipt exactly.
  ipcMain.handle('billing:billToPDF', async (event, billId, out) => {
    const db = getDb();
    const bill = getBillData(db, billId);
    if (!bill) return { success: false, error: 'Bill not found' };

    const opts = receiptSettings(db);

    const { BrowserWindow, dialog } = require('electron');
    const win = event.sender
      ? (BrowserWindow.fromWebContents(event.sender) || BrowserWindow.getAllWindows()[0])
      : BrowserWindow.getAllWindows()[0];
    let pdfWin = null;
    try {
      const upiQrDataUrl = bill.upi_id ? await buildUpiQrDataUrl(bill) : null;

      const receiptHTML = buildReceiptHTML(bill, { ...opts, fontSize: 'medium', upiQrDataUrl });
      if (event.__lan) {
        const mode = out && out.__hbdOutput;
        if (mode === 'html') return { success: true, printable: true, html: receiptHTML };
        if (mode === 'data') {
          const pdfData = await htmlToPdfBuffer(receiptHTML, { preferCSSPageSize: true });
          const safeNo = String(bill.bill_number || billId).replace(/[^A-Za-z0-9_-]/g, '_');
          return fileOut(pdfData, `HotelBarDost_Bill_${safeNo}.pdf`, 'application/pdf');
        }
        return { success: false, error: 'Remote clients must pass an output mode' };
      }
      pdfWin = new BrowserWindow({
        width: 400, height: 800, show: false,
        webPreferences: { nodeIntegration: false, contextIsolation: true }
      });
      await pdfWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(receiptHTML)}`);

      // preferCSSPageSize — the receipt HTML already declares
      // `@page { size: 80mm auto; margin: 0 }`, so Chromium sizes the PDF
      // off that. The old custom pageSize dict (microns) was emitted as
      // inches → a ~2m-wide MediaBox → the PDF looked blank.
      const pdfData = await pdfWin.webContents.printToPDF({
        printBackground: true,
        preferCSSPageSize: true,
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

  ipcMain.handle('billing:testPrint', async (event, out) => {
    const db = getDb();
    const opts = receiptSettings(db);
    // Test print now exercises the REAL renderer + configured layout so what
    // the operator sees on test paper matches production receipts exactly.
    const bill = buildSampleBill(db);
    bill.bill_number = 'TEST-PRINT';
    const html = buildReceiptHTML(bill, { ...opts, upiQrDataUrl: null });
    if (event.__lan) {
      const mode = out && out.__hbdOutput;
      if (mode === 'html') return { success: true, printable: true, html };
      if (mode === 'data') {
        const buf = await htmlToPdfBuffer(html);
        return fileOut(buf, 'test-print.pdf', 'application/pdf');
      }
      return { success: false, error: 'Remote clients must pass an output mode' };
    }
    return printThermalHtml(html, { paperSize: opts.paperSize, printerName: opts.printerName, copies: 1 });
  });

  ipcMain.handle('billing:getKhataBills', () => {
    const deny = deniedFor('billing:getKhataBills');
    if (deny) return deny;
    const db = getDb();
    const stmt = db.prepare(`
      SELECT b.*,
        COALESCE(b.table_label, t.table_number) as table_number,
        t.floor_name,
        u.name as cashier_name,
        cu.name as collected_by_name,
        COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.bill_id = b.id AND p.status = 'completed'), 0) as collected,
        COALESCE((SELECT SUM(r.grand_total) FROM sales_returns r WHERE r.bill_id = b.id), 0) as returned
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
      const r = stmt.getAsObject();
      // Owed remainder, not the whole bill — same outstanding rule as
      // getKhataSummary (partial pay + partial collects + returns reduce it).
      r.outstanding = Math.max(0, Number(r.grand_total) - Number(r.collected) - Number(r.returned));
      bills.push(r);
    }
    stmt.free();
    return bills;
  });

  ipcMain.handle('billing:collectKhata', (_, billId, collectedBy, collectionMethod, partialAmount = null, idempotencyKey = null) => {
    const deny = deniedFor('billing:collectKhata');
    if (deny) return deny;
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
  ipcMain.handle('billing:getKhataCollections', (_, startDate = null, endDate = null) => {
    const deny = deniedFor('billing:getKhataCollections');
    if (deny) return deny;
    const db = getDb();
    const ranged = Boolean(startDate && endDate);
    const stmt = db.prepare(`
      SELECT p.id, p.bill_id, p.amount, p.method, p.completed_at, p.created_at,
        b.bill_number, b.khata_customer_name, b.customer_id,
        c.name as cust_name, u.name as collected_by_name
      FROM payments p
      JOIN bills b ON b.id = p.bill_id
      LEFT JOIN customers c ON c.id = b.customer_id
      LEFT JOIN users u ON u.id = p.collected_by
      WHERE b.khata_status IS NOT NULL AND p.status = 'completed' ${visClause(db, 'bills', 'b')}
      ${ranged ? 'AND date(p.completed_at) BETWEEN date(?) AND date(?)' : ''}
      ORDER BY p.completed_at DESC
    `);
    if (ranged) stmt.bind([startDate, endDate]);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    stmt.free();
    return rows;
  });

  ipcMain.handle('billing:getKhataSummary', () => {
    const deny = deniedFor('billing:getKhataSummary');
    if (deny) return deny;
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
          b.khata_customer_name, b.collected_at,
          o.id as order_id, o.order_type,
          ${hasColumn(db, 'orders', 'served_by') ? 'w.name' : 'NULL'} as waiter_name,
          COALESCE(b.table_label, t.table_number) as table_number, t.floor_name
        FROM bills b
        JOIN orders o ON b.order_id = o.id
        LEFT JOIN tables t ON o.table_id = t.id
        ${hasColumn(db, 'orders', 'served_by') ? 'LEFT JOIN users w ON w.id = o.served_by' : ''}
        WHERE (
          date(COALESCE(b.paid_at, b.billed_at)) BETWEEN date(?) AND date(?)
          -- A khata bill collected in-range stays findable on its collection
          -- day even when the bill itself is older — collecting today should
          -- show in today's history, not only under the original bill date.
          OR (b.khata_status = 'collected' AND date(b.collected_at) BETWEEN date(?) AND date(?))
        ) ${visClause(db, 'bills', 'b')}
        ORDER BY COALESCE(b.paid_at, b.billed_at) DESC
      `);
      billsStmt.bind([from, to, from, to]);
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

  // Regenerate-bill is a PosScreen cashier flow (PinConfirmModal). It still
  // requires the txn PIN (or owner PIN when txn PIN isn't configured) — the
  // printed bill is a fiscal document, so removing/reverting it can't be a
  // PIN-less click. Cloud approval path kept for remote-owner sign-off.
  // opts.regenerate only controls forceVoid (bills with recorded payments
  // refund them inside the same tx).
  ipcMain.handle('billing:cancelBill', async (_, billId, opts = {}) => {
    const deny = deniedFor('billing:cancelBill');
    if (deny) return deny;
    const db = getDb();
    try {
      const gate = opts.remoteApprovalId
        ? cloudApprovals.gateByApproval(db, opts.remoteApprovalId, 'bill_regenerate')
        : requireTxnPin(db, opts.pin, 'bill_void');
      if (!gate.ok) return { success: false, error: gate.error, lockedFor: gate.lockedFor };
      const roomRev = await reverseRoomChargeIfAny(db, billId, opts.reason);
      if (!roomRev.ok) return { success: false, error: roomRev.error, code: roomRev.code };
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
  ipcMain.handle('billing:voidBill', async (_, { billId, pin, reason = null, reopen = false, remoteApprovalId = null } = {}) => {
    const deny = deniedFor('billing:voidBill');
    if (deny) return deny;
    const db = getDb();
    const scope = 'bill_void';
    try {
      const gate = remoteApprovalId
        ? cloudApprovals.gateByApproval(db, remoteApprovalId, scope)
        : requireTxnPin(db, pin, scope);
      if (!gate.ok) return { success: false, error: gate.error, lockedFor: gate.lockedFor };
      const owner = gate.owner;

      const roomRev = await reverseRoomChargeIfAny(db, billId, reason);
      if (!roomRev.ok) return { success: false, error: roomRev.error, code: roomRev.code };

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
        // Keep the v2 shadow status in step — the raw UPDATE above bypasses
        // OrderService.transition, and a stale 'cancelled' v2 row made the
        // order look dead to every v2 reader (the 2026-11-14 incident).
        try {
          db.prepare(`INSERT INTO order_v2_status (order_id, status) VALUES (?, 'open')
             ON CONFLICT(order_id) DO UPDATE SET status='open', updated_at=datetime('now','localtime')`).run([result.orderId]);
        } catch (_) { /* pre-v39 schema — no v2 table */ }
        bumpOrderRevision(db, result.orderId);
        const tq = db.prepare('SELECT table_id FROM orders WHERE id=?');
        tq.bind([result.orderId]);
        const orow = tq.step() ? tq.getAsObject() : null;
        tq.free();
        if (orow?.table_id) {
          db.prepare("UPDATE tables SET status='occupied' WHERE id=?").run([orow.table_id]);
        }
        writeAudit(db, {
          actorId: owner.id, actorName: owner.name,
          action: 'order_reopen', entityType: 'order', entityId: result.orderId,
          entityLabel: voidBillRow?.bill_number ? `← ${voidBillRow.bill_number}` : `#${result.orderId}`,
          detail: 'void+reopen — order back on floor for re-billing',
          amount: voidBillRow?.grand_total,
        });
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
  ipcMain.handle('billing:unvoidBill', (_, { billId, pin, reason = null, remoteApprovalId = null } = {}) => {
    const deny = deniedFor('billing:unvoidBill');
    if (deny) return deny;
    const db = getDb();
    const scope = 'bill_unvoid';
    try {
      const gate = remoteApprovalId
        ? cloudApprovals.gateByApproval(db, remoteApprovalId, scope)
        : requireTxnPin(db, pin, scope);
      if (!gate.ok) return { success: false, error: gate.error, lockedFor: gate.lockedFor };
      const owner = gate.owner;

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
  ipcMain.handle('billing:returnItems', (_, { billId, items, pin, reason = null, refundMethod = 'cash', idempotencyKey = null, remoteApprovalId = null } = {}) => {
    const deny = deniedFor('billing:returnItems');
    if (deny) return deny;
    const db = getDb();
    const scope = 'sales_return';
    try {
      const gate = remoteApprovalId
        ? cloudApprovals.gateByApproval(db, remoteApprovalId, scope)
        : requireTxnPin(db, pin, scope);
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
  // Owner Bill & Money Audit — every money-editing event in a range, grouped:
  // voids (with re-bill lineage), reopens, restores, returns, discounts,
  // price overrides and menu rate changes. Audit events carry actor + when;
  // voided bills join the void actor via voided_by and the successor via
  // replaces_bill_id.
  ipcMain.handle('billing:getAuditTrail', (_, range = {}) => {
    const db = getDb();
    try {
      const from = range.from || range.start || '2000-01-01';
      const to = range.to || range.end || '2100-01-01';
      const between = (col) => `date(${col}) BETWEEN date(?) AND date(?)`;
      const rows = (sql, binds = [from, to]) => {
        try {
          const st = db.prepare(sql);
          st.bind(binds);
          const out = [];
          while (st.step()) out.push(st.getAsObject());
          st.free();
          return out;
        } catch (_) { return []; }
      };
      const hasReplaces = hasColumn(db, 'bills', 'replaces_bill_id');
      const hasVoidedBy = hasColumn(db, 'bills', 'voided_by');

      const voids = rows(`
        SELECT b.id, b.bill_number, b.grand_total, b.voided_at, b.void_reason,
               COALESCE(b.table_label, t.table_number) as table_number,
               ${hasVoidedBy ? 'u.name' : 'NULL'} as voided_by_name,
               ${hasReplaces ? 'nb.bill_number' : 'NULL'} as replaced_by,
               o.id as order_id, o.status as order_status
        FROM bills b
        LEFT JOIN orders o ON o.id = b.order_id
        LEFT JOIN tables t ON t.id = o.table_id
        ${hasVoidedBy ? 'LEFT JOIN users u ON u.id = b.voided_by' : ''}
        ${hasReplaces ? 'LEFT JOIN bills nb ON nb.replaces_bill_id = b.id' : ''}
        WHERE COALESCE(b.is_voided,0) = 1 AND ${between('b.voided_at')}
        ORDER BY b.voided_at DESC`);

      const events = rows(`
        SELECT id, created_at, actor_name, action, entity_type, entity_id,
               entity_label, detail, amount
        FROM audit_events
        WHERE ${between('created_at')}
          AND action IN ('bill_void','bill_unvoid','order_reopen','bill_discount',
                         'sales_return','price_override','menu_price_change')
        ORDER BY created_at DESC`);

      const discounts = rows(`
        SELECT b.id, b.bill_number, b.discount_type, b.discount_amount,
               b.grand_total, b.billed_at,
               COALESCE(b.table_label, t.table_number) as table_number
        FROM bills b
        LEFT JOIN orders o ON o.id = b.order_id
        LEFT JOIN tables t ON t.id = o.table_id
        WHERE COALESCE(b.is_voided,0) = 0 AND COALESCE(b.discount_amount,0) > 0
          AND ${between('b.billed_at')}
        ORDER BY b.billed_at DESC`);

      const returns = rows(`
        SELECT r.id, r.return_number, r.bill_id, b.bill_number,
               r.grand_total, r.created_at, r.reason,
               (SELECT GROUP_CONCAT(ri.item_name_snapshot || ' ×' || ri.quantity, ', ')
                FROM sales_return_items ri WHERE ri.return_id = r.id) as items
        FROM sales_returns r
        LEFT JOIN bills b ON b.id = r.bill_id
        WHERE ${between('r.created_at')}
        ORDER BY r.created_at DESC`);

      const overrides = rows(`
        SELECT oi.id, oi.item_name, oi.original_price, oi.unit_price,
               oi.quantity, o.id as order_id,
               COALESCE(t.table_number, 'Quick') as table_number,
               b.bill_number, o.updated_at
        FROM order_items oi
        JOIN orders o ON o.id = oi.order_id
        LEFT JOIN tables t ON t.id = o.table_id
        LEFT JOIN bills b ON b.order_id = o.id AND COALESCE(b.is_voided,0) = 0
        WHERE COALESCE(oi.price_overridden,0) = 1 AND ${between('o.updated_at')}
        ORDER BY o.updated_at DESC`);

      return { success: true, voids, events, discounts, returns, overrides };
    } catch (e) { return { success: false, error: e.message }; }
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
  ipcMain.handle('billing:khataStatementToPDF', async (event, customerId, out) => {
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

      if (event.__lan) {
        const mode = out && out.__hbdOutput;
        if (mode === 'html') return { success: true, printable: true, html };
        if (mode === 'data') {
          const pdfData = await htmlToPdfBuffer(html);
          const safeName = String(cust.name || customerId).replace(/[^A-Za-z0-9_-]/g, '_');
          return fileOut(pdfData, `HotelBarDost_Khata_${safeName}.pdf`, 'application/pdf');
        }
        return { success: false, error: 'Remote clients must pass an output mode' };
      }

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
      ${hasColumn(db, 'bills', 'replaces_bill_id') ? 'rb.bill_number' : 'NULL'} as replaces_bill_number,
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
    ${hasColumn(db, 'bills', 'replaces_bill_id') ? 'LEFT JOIN bills rb ON rb.id = b.replaces_bill_id' : ''}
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

  // Print items come from the immutable bill_items snapshot — NOT live
  // order_items (post-bill cart edits / returns must never rewrite a bill
  // the customer already took home). is_liquor resolved exactly like
  // BillingTransactionService._enrichBillItems: menu flag OR inventory flag.
  const miHasLiq = hasColumn(db, 'menu_items', 'is_liquor');
  const invHasLiq = hasColumn(db, 'inventory_items', 'is_liquor');
  const liqSel = `${miHasLiq ? 'COALESCE(mi.is_liquor,0)' : '0'} + ${invHasLiq ? 'COALESCE(ii.is_liquor,0)' : '0'} as is_liquor`;
  let items = [];
  try {
    const biStmt = db.prepare(`
      SELECT bi.item_name_snapshot as item_name, bi.quantity,
        bi.unit_price, bi.line_total as total, bi.peg_size_ml,
        ${liqSel}
      FROM bill_items bi
      LEFT JOIN menu_items mi ON mi.id = bi.menu_item_id
      LEFT JOIN inventory_items ii ON ii.id = bi.inventory_item_id
      WHERE bi.bill_id = ?
      ORDER BY bi.id
    `);
    biStmt.bind([bill.id]);
    while (biStmt.step()) items.push(biStmt.getAsObject());
    biStmt.free();
  } catch (_) { items = []; }

  if (items.length === 0) {
    // Pre-v17 bills have no snapshot rows — fall back to the order lines.
    const itemsStmt = db.prepare(`
      SELECT oi.item_name, oi.quantity,
        oi.unit_price,
        (oi.quantity * oi.unit_price) as total,
        ${hasColumn(db, 'order_items', 'price_overridden') ? 'oi.original_price, oi.price_overridden,' : ''}
        mi.peg_size_ml,
        ${liqSel}
      FROM order_items oi
      LEFT JOIN menu_items mi ON mi.id = oi.menu_item_id
      LEFT JOIN inventory_items ii ON ii.id = mi.inventory_item_id
      WHERE oi.order_id = ?
      ORDER BY oi.id
    `);
    itemsStmt.bind([bill.order_id]);
    while (itemsStmt.step()) {
      items.push(itemsStmt.getAsObject());
    }
    itemsStmt.free();
  }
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


// Synthetic bill for Settings preview + test print on a fresh install.
// Everything downstream only READS it — nothing is persisted.
function buildSampleBill(db) {
  const g = (key) => {
    try {
      const s = db.prepare('SELECT value FROM settings WHERE key=?');
      s.bind([key]); s.step();
      const v = s.getAsObject()?.value; s.free();
      return v || null;
    } catch (_) { return null; }
  };
  const now = new Date().toISOString();
  return {
    bill_number: 'BILL-0001', created_at: now, paid_at: now,
    table_number: 'T4', floor_name: 'AC', order_type: 'dine_in',
    cashier_name: 'Cashier', waiter_name: 'Waiter',
    customer_name: null, khata_customer_name: null,
    items: [
      { item_name: 'Royal Stag 60ml', quantity: 2, unit_price: 120, total: 240, is_liquor: 1, peg_size_ml: 60 },
      { item_name: 'Kingfisher Premium 650ml', quantity: 1, unit_price: 180, total: 180, is_liquor: 1 },
      { item_name: 'Chicken Masala', quantity: 1, unit_price: 220, total: 220, is_liquor: 0 },
      { item_name: 'MW Water 1L', quantity: 1, unit_price: 20, total: 20, is_liquor: 0 },
    ],
    subtotal: 660, grand_total: 660, discount_amount: 0,
    food_gst_amount: 0, liquor_excise_amount: 0, gst_amount: 0,
    payment_method: 'cash',
    payments: [{ amount: 660, method: 'cash', status: 'completed' }],
    restaurant_name: g('restaurant_name') || 'HotelBarDost Bar & Restaurant',
    restaurant_address: g('restaurant_address'), restaurant_phone: g('restaurant_phone'),
    restaurant_gstin: g('restaurant_gstin'), restaurant_license: g('license_number'),
    restaurant_logo: null, upi_id: g('upi_id'), upi_payee_name: g('upi_payee_name'),
  };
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
    font-family: 'Segoe UI Variable Text', 'Segoe UI', 'Nirmala UI', -apple-system, BlinkMacSystemFont, Arial, sans-serif;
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
