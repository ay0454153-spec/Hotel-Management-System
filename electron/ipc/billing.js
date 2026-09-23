// electron/ipc/billing.js
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');
const { buildUpiUrl, buildUpiQrDataUrl } = require('../utils/upi');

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

      saveDb()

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

      // UPI QR on the receipt when the bill was paid via UPI — best-effort.
      const upiQrDataUrl = bill.payment_method === 'upi' ? await buildUpiQrDataUrl(bill) : null;

      const receiptHTML = buildReceiptHTML(bill, paperSize, fontSize, footerText, upiQrDataUrl)
      await printWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(receiptHTML)}`)

      const printOptions = {
        silent: true,
        printBackground: true,
        deviceName: printerName || undefined,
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
          printWin.webContents.print(printOptions, (success, reason) => {
            if (success) resolve()
            else reject(new Error(reason || 'Print failed'))
          })
        }),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Print timeout')), 15000)
        )
      ])

      printWin.close()
      printWin = null
      if (win && !win.isDestroyed()) win.focus()
      return { success: true }
    } catch (err) {
      if (printWin) {
        try { printWin.close() } catch (_) {}
      }
      const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0]
      if (win && !win.isDestroyed()) win.focus()
      return { success: false, error: err.message }
    }
  }

  ipcMain.handle('billing:completePayment', (_, billId, paymentMethod, khataCustomerName = null, khataCustomerId = null, amount = null) => {
    const db = getDb();
    try {
      // Phase 8: atomic payment — BillingTransactionService -> PaymentService.
      // Money settlement only; never touches stock. Khata records no payment
      // row (credit sale — collection happens via billing:collectKhata).
      // amount omitted/null → full settlement (existing behavior); a smaller
      // amount records a partial payment and leaves the bill unpaid.
      const { BillingTransactionService } = require('../../services/commercial/BillingTransactionService');
      const billingTx = new BillingTransactionService(db);
      const result = billingTx.completePayment({
        billId,
        paymentMethod: paymentMethod || 'cash',
        khataCustomerName: khataCustomerName || null,
        khataCustomerId: khataCustomerId || null,
        amount: (amount === null || amount === undefined || amount === '') ? null : Number(amount)
      });

      saveDb();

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
      SELECT b.*, o.notes as order_notes, t.table_number, t.floor_name,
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
      WHERE b.id=?
    `);
    billStmt.bind([id]);
    billStmt.step();
    const bill = billStmt.getAsObject();
    billStmt.free();

    if (!bill || !bill.id) return null;

    const itemsStmt = db.prepare(`
      SELECT oi.item_name, oi.quantity, oi.unit_price, (oi.quantity * oi.unit_price) as total
      FROM order_items oi WHERE oi.order_id=?
    `);
    itemsStmt.bind([bill.order_id]);
    const items = [];
    while (itemsStmt.step()) {
      items.push(itemsStmt.getAsObject());
    }
    itemsStmt.free();
    bill.items = items;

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
    const paidTotal = payments
      .filter(p => p.status === 'completed')
      .reduce((s, p) => s + Number(p.amount || 0), 0);
    bill.paid_amount = paidTotal;
    bill.remaining = Math.max(0, Number(bill.grand_total) - paidTotal);
    bill.payment_state = bill.is_voided
      ? 'voided'
      : paidTotal >= Number(bill.grand_total) - 0.001
        ? 'paid'
        : paidTotal > 0 ? 'partially_paid' : 'unpaid';

    return bill;
  });

  ipcMain.handle('billing:getRecent', (_, limit) => {
    const db = getDb();
    const stmt = db.prepare(`
      SELECT b.*, t.table_number, u.name as cashier_name
      FROM bills b
      LEFT JOIN orders o ON b.order_id = o.id
      LEFT JOIN tables t ON o.table_id = t.id
      LEFT JOIN users u ON b.created_by = u.id
      ORDER BY b.paid_at DESC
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
      SELECT b.*, t.table_number
      FROM bills b
      LEFT JOIN orders o ON b.order_id = o.id
      LEFT JOIN tables t ON o.table_id = t.id
      WHERE date(b.paid_at) BETWEEN date(?) AND date(?)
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

  ipcMain.handle('billing:getTodayStats', () => {
    const db = getDb();

    const total = db.prepare(`
      SELECT
        COUNT(*) as bill_count,
        COALESCE(SUM(grand_total), 0) as total_amount,
        COALESCE(SUM(CASE WHEN khata_status = 'pending'
          THEN grand_total ELSE 0 END), 0) as khata_amount,
        COALESCE(SUM(CASE WHEN khata_status IS NULL
          OR khata_status = 'collected'
          THEN grand_total ELSE 0 END), 0) as cash_amount
      FROM bills
      WHERE date(paid_at) = date('now', 'localtime')
    `);
    total.step();
    const totalResult = total.getAsObject();
    total.free();

    return {
      bill_count: totalResult?.bill_count || 0,
      total_amount: totalResult?.total_amount || 0,
      khata_amount: totalResult?.khata_amount || 0,
      cash_amount: totalResult?.cash_amount || 0,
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
          AND b.khata_status = 'pending'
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

    try {
      const { BrowserWindow } = require('electron');
      const win = BrowserWindow.fromWebContents(event.sender);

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

      // Build receipt HTML — UPI QR included when the bill was paid via UPI.
      const upiQrDataUrl = bill.payment_method === 'upi' ? await buildUpiQrDataUrl(bill) : null;

      const receiptHTML = buildReceiptHTML(bill, paperSize, fontSize, footerText, upiQrDataUrl);

      // Load the HTML content
      await printWin.loadURL(
        `data:text/html;charset=utf-8,${
          encodeURIComponent(receiptHTML)
        }`
      );

      // Print options
      const printOptions = {
        silent: true,
        printBackground: true,
        deviceName: printerName || undefined,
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
          printWin.webContents.print(printOptions,
            (success, reason) => {
              if (success) resolve()
              else {
                // Provide specific error messages based on common issues
                if (!printerName) {
                  reject(new Error('No printer selected. Please select a printer in Settings.'))
                } else if (reason && reason.includes('cancelled')) {
                  reject(new Error('Print was cancelled.'))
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
            15000
          )
        )
      ])

      printWin.close();
      printWin = null;
      // Restore focus to main window after print — prevents "first click ignored" bug
      if (win && !win.isDestroyed()) win.focus();
      return { success: true };

    } catch (err) {
      if (printWin) {
        try { printWin.close() } catch (_) {}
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
      const upiQrDataUrl = bill.payment_method === 'upi' ? await buildUpiQrDataUrl(bill) : null;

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

      // Print options
      const printOptions = {
        silent: true,
        printBackground: true,
        deviceName: printerName || undefined,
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
          printWin.webContents.print(printOptions,
            (success, reason) => {
              if (success) resolve()
              else {
                // Provide specific error messages based on common issues
                if (!printerName) {
                  reject(new Error('No printer selected. Please select a printer in Settings.'))
                } else if (reason && reason.includes('cancelled')) {
                  reject(new Error('Print was cancelled.'))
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
            15000
          )
        )
      ])

      printWin.close();
      printWin = null;
      return { success: true };

    } catch (err) {
      if (printWin) {
        try { printWin.close() } catch (_) {}
      }
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('billing:getKhataBills', () => {
    const db = getDb();
    const stmt = db.prepare(`
      SELECT b.*,
        t.table_number,
        t.floor_name,
        u.name as cashier_name,
        cu.name as collected_by_name
      FROM bills b
      LEFT JOIN orders o ON b.order_id = o.id
      LEFT JOIN tables t ON o.table_id = t.id
      LEFT JOIN users u ON b.created_by = u.id
      LEFT JOIN users cu ON b.collected_by = cu.id
      WHERE b.khata_status IS NOT NULL
      ORDER BY b.paid_at DESC
    `);
    const bills = [];
    while (stmt.step()) {
      bills.push(stmt.getAsObject());
    }
    stmt.free();
    return bills;
  });

  ipcMain.handle('billing:collectKhata', (_, billId, collectedBy, collectionMethod, partialAmount = null) => {
    const db = getDb();
    try {
      // Phase 8: atomic Khata collection via PaymentService — auditable
      // payments row per collection, pending-status guard, over-collection
      // and double-collection rejected. Outstanding tracked via grand_total
      // reduction (existing mechanism preserved).
      const { PaymentService } = require('../../services/commercial/PaymentService');
      const paymentService = new PaymentService(db);
      const result = paymentService.collectKhata({
        billId,
        collectedBy: collectedBy || null,
        method: collectionMethod || 'cash',
        amount: partialAmount
      });

      saveDb();
      return { success: true, ...result };
    } catch (e) {
      return { success: false, error: e.message, code: e.code || null };
    }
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
        t.table_number,
        ${hasCustomers ? 'c.name as cust_name, c.phone as cust_phone, c.address as cust_address,' : "NULL as cust_name, NULL as cust_phone, NULL as cust_address,"}
        ${hasGroupId ? 'c.group_id,' : 'NULL as group_id,'}
        ${hasGroups ? 'cg.name as group_name,' : 'NULL as group_name,'}
        COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.bill_id = b.id AND p.status = 'completed'), 0) as collected
      FROM bills b
      LEFT JOIN orders o ON b.order_id = o.id
      LEFT JOIN tables t ON o.table_id = t.id
      ${hasCustomers ? 'LEFT JOIN customers c ON b.customer_id = c.id' : ''}
      ${hasGroups ? 'LEFT JOIN customer_groups cg ON c.group_id = cg.id' : ''}
      WHERE b.khata_status = 'pending'
      ORDER BY b.paid_at DESC
    `);
    const allBills = [];
    while (billsStmt.step()) {
      const r = billsStmt.getAsObject();
      r.outstanding = Math.max(0, Number(r.grand_total) - Number(r.collected));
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
        t.table_number,
        u.name as collected_by_name
      FROM bills b
      LEFT JOIN orders o ON b.order_id = o.id
      LEFT JOIN tables t ON o.table_id = t.id
      LEFT JOIN users u ON b.collected_by = u.id
      WHERE b.khata_status = 'collected'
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
      const from = rf.from || single || new Date().toISOString().split('T')[0];
      const to = rf.to || single || from;

      // Get all bills in the date range. COALESCE(paid_at, billed_at) — a bill
      // that was generated but never payment-completed (e.g. khata settled at
      // bill time) has paid_at NULL; it still belongs in history on its billed
      // date, otherwise it vanishes here while showing in Khata outstanding.
      const billsStmt = db.prepare(`
        SELECT b.id, b.bill_number,
          b.grand_total, b.payment_method,
          COALESCE(b.paid_at, b.billed_at) as paid_at, b.khata_status,
          b.khata_customer_name,
          o.id as order_id, o.order_type,
          t.table_number, t.floor_name
        FROM bills b
        JOIN orders o ON b.order_id = o.id
        LEFT JOIN tables t ON o.table_id = t.id
        WHERE date(COALESCE(b.paid_at, b.billed_at)) BETWEEN date(?) AND date(?)
        ORDER BY COALESCE(b.paid_at, b.billed_at) DESC
      `);
      billsStmt.bind([from, to]);
      const bills = [];
      while (billsStmt.step()) {
        bills.push(billsStmt.getAsObject());
      }
      billsStmt.free();

      const result = [];

      for (const bill of bills) {
        // Get food items for this order
        const foodItemsStmt = db.prepare(`
          SELECT oi.item_name, oi.quantity,
            oi.unit_price, ii.is_liquor,
            c.name as category_name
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
          result.push({
            ...bill,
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
      const from = rf.from || single || new Date().toISOString().split('T')[0];
      const to = rf.to || single || from;

      const billsStmt = db.prepare(`
        SELECT b.id, b.bill_number,
          b.grand_total, b.payment_method,
          COALESCE(b.paid_at, b.billed_at) as paid_at, b.khata_status,
          b.khata_customer_name,
          o.id as order_id, o.order_type,
          t.table_number, t.floor_name
        FROM bills b
        JOIN orders o ON b.order_id = o.id
        LEFT JOIN tables t ON o.table_id = t.id
        WHERE date(COALESCE(b.paid_at, b.billed_at)) BETWEEN date(?) AND date(?)
        ORDER BY COALESCE(b.paid_at, b.billed_at) DESC
      `);
      billsStmt.bind([from, to]);
      const bills = [];
      while (billsStmt.step()) {
        bills.push(billsStmt.getAsObject());
      }
      billsStmt.free();

      const result = [];

      for (const bill of bills) {
        // Get liquor items for this order
        const liquorItemsStmt = db.prepare(`
          SELECT oi.item_name, oi.quantity,
            oi.unit_price, mi.peg_size_ml,
            ii.is_liquor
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
          result.push({
            ...bill,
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
          AND o.status = 'billed'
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
        SELECT b.id, b.bill_number,
          b.grand_total, o.id as order_id,
          o.table_id
        FROM bills b
        JOIN orders o ON b.order_id = o.id
        WHERE o.id = ?
          AND o.status = 'billed'
        ORDER BY b.id DESC
        LIMIT 1
      `);
      billStmt.bind([orderId]);
      billStmt.step();
      const bill = billStmt.getAsObject();
      billStmt.free();
      if (!bill || !bill.id) return null;

      const itemsStmt = db.prepare(`
        SELECT oi.menu_item_id, oi.item_name, oi.quantity, oi.unit_price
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
          b.is_voided, b.created_at,
          o.id as order_id, o.status as order_status, o.customer_name,
          COALESCE((SELECT SUM(p.amount) FROM payments p
                    WHERE p.bill_id = b.id AND p.status = 'completed'), 0) as paid_amount
        FROM bills b
        JOIN orders o ON b.order_id = o.id
        WHERE o.table_id = ?
          AND o.status = 'billed'
          AND b.is_voided = 0
        ORDER BY b.id DESC
      `);
      stmt.bind([tableId]);
      const bills = [];
      while (stmt.step()) {
        const row = stmt.getAsObject();
        const paid = Number(row.paid_amount || 0);
        const total = Number(row.grand_total || 0);
        row.remaining = Math.max(0, total - paid);
        row.payment_state = paid >= total - 0.001 ? 'paid' : paid > 0 ? 'partially_paid' : 'unpaid';
        bills.push(row);
      }
      stmt.free();
      return bills;
    } catch (e) {
      return [];
    }
  });

  ipcMain.handle('billing:cancelBill', (_, billId) => {
    const db = getDb();
    try {
      // Phase 7: atomic cancellation — reverses every bill OUT movement
      // (restoring counter stock), cancels the order, and releases the table.
      // All stock mutation flows through BillingTransactionService ->
      // ReversalService -> StockService. No direct stock writes here.
      const { BillingTransactionService } = require('../../services/commercial/BillingTransactionService');
      const billingTx = new BillingTransactionService(db);
      const result = billingTx.cancelBill(billId);

      saveDb();
      return { success: true, ...result };
    } catch (e) {
      return { success: false, error: e.message, code: e.code || null };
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
         WHERE b.customer_id = ?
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

// Helper function to get bill data
function getBillData(db, billId) {
  const billStmt = db.prepare(`
    SELECT b.*,
      o.notes as order_notes,
      o.order_type,
      COALESCE(b.customer_name, o.customer_name) as customer_name,
      COALESCE(b.customer_phone, o.customer_phone) as customer_phone,
      b.customer_address,
      t.table_number, t.floor_name,
      u.name as cashier_name,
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
    LEFT JOIN settings rs ON rs.key='restaurant_name'
    LEFT JOIN settings ra ON ra.key='restaurant_address'
    LEFT JOIN settings rp ON rp.key='restaurant_phone'
    LEFT JOIN settings rg ON rg.key='restaurant_gstin'
    LEFT JOIN settings rl ON rl.key='license_number'
    LEFT JOIN settings rlogo ON rlogo.key='last_restaurant_logo'
    LEFT JOIN settings rupi ON rupi.key='upi_id'
    LEFT JOIN settings rpn ON rpn.key='upi_payee_name'
    WHERE b.id = ?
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

// Helper to format cashier name as "First L."
function formatCashierName(fullName) {
  if (!fullName) return 'Staff';
  const parts = fullName.trim().split(' ');
  if (parts.length === 1) return parts[0];
  const firstName = parts[0];
  const lastNameInitial = parts[parts.length - 1].charAt(0).toUpperCase();
  return `${firstName} ${lastNameInitial}.`;
}

// Helper to build receipt HTML string
function buildReceiptHTML(bill, paperSize, fontSize = 'medium', footerText = '', upiQrDataUrl = null) {
  const widthMm = paperSize === '58mm' ? 52 : 72;
  const pageSizeMm = paperSize === '58mm' ? '58mm' : '80mm';
  const itemColWidth = paperSize === '58mm' ? '40%' : '45%';
  const qtyColWidth = paperSize === '58mm' ? '15%' : '12%';
  const rateColWidth = paperSize === '58mm' ? '22%' : '20%';
  const amtColWidth = '23%';
  const fontSizeMap = {
    'small': paperSize === '58mm' ? '8px' : '10px',
    'medium': paperSize === '58mm' ? '10px' : '12px',
    'large': paperSize === '58mm' ? '12px' : '14px'
  };
  const baseFontSize = fontSizeMap[fontSize] || fontSizeMap['medium'];
  const customFooter = footerText.trim() || 'You made our day! Hope we made yours too. Visit again!';

  const itemRows = (bill.items || []).map(item => `
    <tr>
      <td style="text-align:left;padding:3px 2px;vertical-align:top;word-break:break-word;width:${itemColWidth}">
        ${item.item_name}
      </td>
      <td style="text-align:center;padding:3px 2px;vertical-align:top;width:${qtyColWidth}">
        ${item.quantity}
      </td>
      <td style="text-align:right;padding:3px 2px;vertical-align:top;width:${rateColWidth}">
        ${Number(item.unit_price).toFixed(0)}
      </td>
      <td style="text-align:right;padding:3px 2px;vertical-align:top;width:${amtColWidth}">
        ${Number(item.total).toFixed(0)}
      </td>
    </tr>
  `).join('');

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  @page {
    size: ${pageSizeMm} auto;
    margin: 0;
  }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif;
    font-size: ${baseFontSize};
    width: ${widthMm}mm;
    margin: 0 auto;
    padding: 2mm 2mm 2mm 3mm;
    color: #000;
    background: #fff;
    line-height: 1.3;
  }
  .center { text-align: center; }
  .bold { font-weight: 700; }
  .upper { text-transform: uppercase; letter-spacing: 0.5px; }
  .divider-thick { border-top: 2px solid #000; margin: 6px 0; }
  .divider-thin { border-top: 1px solid #000; margin: 4px 0; }
  .divider-dashed { border-top: 1px dashed #000; margin: 4px 0; }
  table { width: 100%; border-collapse: collapse; font-size: ${baseFontSize}; }
  .row-space { display: flex; justify-content: space-between; margin-bottom: 3px; }
  .section-header { 
    font-size: calc(${baseFontSize} - 1px); 
    font-weight: 700; 
    text-transform: uppercase; 
    letter-spacing: 0.3px;
    margin: 6px 0 3px 0;
  }
  .total-row { font-size: calc(${baseFontSize} + 3px); font-weight: 700; margin-top: 4px; }
  .small-text { font-size: calc(${baseFontSize} - 1px); }
</style>
</head>
<body>

${bill.restaurant_logo
  ? `<div class="center" style="font-size:32px;margin-bottom:4px">
       ${bill.restaurant_logo}
     </div>` : ''}
<div class="center bold" style="font-size:14px;
  text-transform:uppercase;margin-bottom:4px">
  ${bill.restaurant_name || 'HotelBarDost Bar & Restaurant'}
</div>
${bill.restaurant_address
  ? `<div class="center" style="font-size:10px">
       ${bill.restaurant_address}
     </div>` : ''}
${bill.restaurant_phone
  ? `<div class="center" style="font-size:10px">
       Ph: ${bill.restaurant_phone}
     </div>` : ''}
${bill.restaurant_gstin
  ? `<div class="center" style="font-size:10px">
       GSTIN: ${bill.restaurant_gstin}
     </div>` : ''}
${bill.restaurant_license
  ? `<div class="center" style="font-size:10px">
       License: ${bill.restaurant_license}
     </div>` : ''}

<div class="divider-thick"></div>

<div class="row-space">
  <span>Bill No:</span>
  <span class="bold">${bill.bill_number}</span>
</div>
<div class="row-space">
  <span>Customer:</span>
  <span>${bill.customer_name || bill.khata_customer_name || 'Walk-in'}</span>
</div>
<div class="row-space">
  <span>Table:</span>
  <span>${bill.table_number || (bill.order_type === 'delivery' ? 'Delivery' : 'Takeaway')}</span>
</div>
${bill.customer_phone
  ? `<div class="row-space">
       <span>Phone:</span>
       <span>${bill.customer_phone}</span>
     </div>` : ''}
<div class="row-space">
  <span>Date:</span>
  <span>${new Date(bill.paid_at || new Date()).toLocaleString('en-IN',{
    day:'2-digit', month:'2-digit', year:'numeric',
    hour:'2-digit', minute:'2-digit', hour12:true
  })}</span>
</div>
<div class="row-space">
  <span>Cashier:</span>
  <span>${formatCashierName(bill.cashier_name)}</span>
</div>

<div class="divider-thin"></div>

<div class="section-header">Items</div>

<table>
  <thead>
    <tr style="font-weight:700; border-bottom:1px solid #000">
      <th style="text-align:left;padding:3px 2px;width:${itemColWidth}">Item</th>
      <th style="text-align:center;padding:3px 2px;width:${qtyColWidth}">Qty</th>
      <th style="text-align:right;padding:3px 2px;width:${rateColWidth}">Rate</th>
      <th style="text-align:right;padding:3px 2px;width:${amtColWidth}">Amt</th>
    </tr>
  </thead>
  <tbody>${itemRows}</tbody>
</table>

<div class="divider-thin"></div>

${bill.food_subtotal > 0 && bill.liquor_subtotal > 0
  ? `<div class="row-space" style="font-size:10px">
       <span>Food Items</span>
       <span>Rs.${Number(bill.food_subtotal).toFixed(2)}</span>
     </div>
     <div class="row-space" style="font-size:10px">
       <span>Liquor Items</span>
       <span>Rs.${Number(bill.liquor_subtotal).toFixed(2)}</span>
     </div>
     <div class="row-space" style="font-size:10px; border-top:1px dashed #000; padding-top:3px; margin-top:2px">
       <span>Subtotal</span>
       <span>Rs.${Number(bill.subtotal).toFixed(2)}</span>
     </div>`
  : `<div class="row-space">
       <span>Subtotal</span>
       <span>Rs.${Number(bill.subtotal).toFixed(2)}</span>
     </div>`
}
${bill.food_gst_percent > 0
  ? `<div class="row-space" style="font-size:10px">
       <span>Food GST (${bill.food_gst_percent}%)</span>
       <span>Rs.${Number(bill.food_gst_amount).toFixed(2)}
       </span>
     </div>` : ''}
${bill.liquor_excise_percent > 0
  ? `<div class="row-space" style="font-size:10px">
       <span>Excise (${bill.liquor_excise_percent}%)</span>
       <span>
         Rs.${Number(bill.liquor_excise_amount).toFixed(2)}
       </span>
     </div>` : ''}
${bill.discount_amount > 0
  ? `<div class="row-space">
       <span>Discount</span>
       <span>
         -Rs.${Number(bill.discount_amount).toFixed(2)}
       </span>
     </div>` : ''}

<div class="divider-thick"></div>

<div class="row-space total-row">
  <span>TOTAL</span>
  <span>Rs.${Number(bill.grand_total).toFixed(2)}</span>
</div>
${(() => {
  const pays = (bill.payments || []).filter(p => p.status === 'completed');
  if (pays.length > 0) {
    const paidSum = pays.reduce((s, p) => s + Number(p.amount || 0), 0);
    const balance = Number(bill.grand_total) - paidSum;
    return pays.map(p => `
<div class="row-space">
  <span>Payment</span>
  <span style="text-transform:uppercase;font-weight:600">
    ${p.method} Rs.${Number(p.amount).toFixed(2)}
  </span>
</div>`).join('') + (balance > 0.001 ? `
<div class="row-space" style="font-weight:700">
  <span>Balance Due</span>
  <span>Rs.${balance.toFixed(2)}</span>
</div>` : '');
  }
  return `
<div class="row-space">
  <span>Payment</span>
  <span style="text-transform:uppercase;font-weight:600">
    ${bill.payment_method}
  </span>
</div>`;
})()}

${upiQrDataUrl
  ? `<div class="divider-dashed"></div>
     <div class="center" style="margin:6px 0">
       <div class="bold" style="font-size:10px;margin-bottom:3px">SCAN TO PAY</div>
       <img src="${upiQrDataUrl}" style="width:38mm;height:38mm" />
       <div style="font-size:9px;margin-top:2px">${bill.upi_id || ''}</div>
     </div>` : ''}

<div class="divider-dash" style="margin-top:10px"></div>

<div class="center" style="margin:6px 0;font-size:10px">
  ${customFooter.split('\n').map(line => `<div>${line}</div>`).join('')}
</div>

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
