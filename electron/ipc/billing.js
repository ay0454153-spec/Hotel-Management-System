// electron/ipc/billing.js
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');

function registerBillingHandlers() {
  ipcMain.handle('billing:generateBill', (_, data) => {
    const db = getDb()
    const {
      table_id, user_id, items,
      subtotal, food_subtotal, liquor_subtotal,
      gst_percent, gst_amount,
      food_gst_percent, food_gst_amount,
      liquor_excise_percent, liquor_excise_amount,
      discount_type, discount_value, discount_amount,
      grand_total, payment_method,
      khata_customer_name, created_by,
    } = data

    try {
      if (!table_id || !items || items.length === 0) {
        return {
          success: false,
          error: 'Missing table_id or items'
        }
      }

      // Get bill prefix
      const prefixStmt = db.prepare(
        "SELECT value FROM settings WHERE key='bill_prefix'"
      )
      const prefixRow = prefixStmt.step()
        ? prefixStmt.getAsObject() : {}
      prefixStmt.free()
      const prefix = prefixRow?.value || 'BILL'

      // Get last bill number
      const lastBillStmt = db.prepare(
        'SELECT bill_number FROM bills ORDER BY id DESC LIMIT 1'
      )
      const lastBillRow = lastBillStmt.step()
        ? lastBillStmt.getAsObject() : {}
      lastBillStmt.free()

      let nextNum = 1
      if (lastBillRow?.bill_number) {
        const parts = lastBillRow.bill_number.split('-')
        nextNum = (parseInt(parts[parts.length - 1]) || 0) + 1
      }
      const billNumber =
        `${prefix}-${String(nextNum).padStart(4, '0')}` 

      // STEP A — Create order
      const orderStmt = db.prepare(`
        INSERT INTO orders
          (table_id, user_id, status,
           created_at, updated_at)
        VALUES
          (?, ?, 'billed',
           datetime('now','localtime'),
           datetime('now','localtime'))
    `)
      orderStmt.run([table_id, user_id || null])
      orderStmt.free()

      // Get order ID
      const orderIdResult = db.exec(
        'SELECT last_insert_rowid() as id'
      )
      const orderId = orderIdResult[0].values[0][0]

      if (!orderId) {
        return {
          success: false,
          error: 'Failed to create order'
        }
      }

      // STEP B — Insert order items
      for (const item of items) {
        const itemStmt = db.prepare(`
          INSERT INTO order_items
            (order_id, menu_item_id, item_name,
             quantity, unit_price)
          VALUES (?, ?, ?, ?, ?)
        `)
        itemStmt.run([
          orderId,
          item.menu_item_id || null,
          item.name,
          item.quantity,
          item.unit_price
        ])
        itemStmt.free()
      }

      // STEP C — Deduct inventory for liquor
      const lowCounterItems = []

      for (const item of items) {
        if (!item.is_liquor) continue
        if (!item.inventory_item_id) continue
        if (!item.peg_size_ml) continue

        const invStmt = db.prepare(
          `SELECT id, current_stock, counter_stock,
            store_stock, bottle_size_ml
           FROM inventory_items WHERE id = ?`
        )
        invStmt.bind([item.inventory_item_id])
        const hasInv = invStmt.step()
        const invItem = hasInv
          ? invStmt.getAsObject() : null
        invStmt.free()

        if (!invItem) continue

        const bottlesToDeduct =
          (item.quantity * item.peg_size_ml) /
          invItem.bottle_size_ml

        const newCounter =
          invItem.counter_stock - bottlesToDeduct
        const newCurrent =
          invItem.current_stock - bottlesToDeduct

        const invUpdateStmt = db.prepare(`
          UPDATE inventory_items
          SET counter_stock = ?,
              current_stock = ?,
              updated_at = datetime('now','localtime')
          WHERE id = ?
        `)
        invUpdateStmt.run([newCounter, newCurrent, invItem.id])
        invUpdateStmt.free()

        const movStmt = db.prepare(`
          INSERT INTO stock_movements
            (inventory_item_id, movement_type,
             quantity, reference_type, reference_id,
             notes, created_by)
          VALUES (?, 'out', ?, 'bill', ?, ?, ?)
        `)
        movStmt.run([
          invItem.id,
          bottlesToDeduct,
          orderId,
          `${item.quantity}x ${item.peg_size_ml}ml`,
          created_by || null
        ])
        movStmt.free()

        if (newCounter < 0) {
          lowCounterItems.push(item.name)
        }
      }

      // STEP D — Handle khata
      const isKhata = payment_method === 'khata'
      const actualPaymentMethod = isKhata
        ? 'cash' : payment_method
      const khataStatus = isKhata ? 'pending' : null
      const khataName = isKhata
        ? (khata_customer_name || 'Customer') : null

      // STEP E — Create bill
      const billStmt = db.prepare(`
        INSERT INTO bills
          (order_id, bill_number, subtotal,
           food_subtotal, liquor_subtotal,
           gst_percent, gst_amount,
           food_gst_percent, food_gst_amount,
           liquor_excise_percent, liquor_excise_amount,
           discount_type, discount_value,
           discount_amount, grand_total,
           payment_method, khata_customer_name,
           khata_status, created_by)
        VALUES
          (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
           ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      billStmt.run([
        orderId, billNumber, subtotal,
        food_subtotal || 0, liquor_subtotal || 0,
        gst_percent || 0, gst_amount || 0,
        food_gst_percent || 0, food_gst_amount || 0,
        liquor_excise_percent || 0,
        liquor_excise_amount || 0,
        discount_type || 'none',
        discount_value || 0,
        discount_amount || 0,
        grand_total, actualPaymentMethod,
        khataName, khataStatus,
        created_by || null
      ])
      billStmt.free()

      // Get bill ID
      const billIdResult = db.exec(
        'SELECT last_insert_rowid() as id'
      )
      const billId = billIdResult[0].values[0][0]

      // STEP F — Set table to billing (yellow)
      const tableStmt = db.prepare(
        "UPDATE tables SET status='billing' WHERE id=?"
      )
      tableStmt.run([table_id])
      tableStmt.free()

      saveDb()

      return {
        success: true,
        billId,
        billNumber,
        orderId,
        lowCounterWarning: lowCounterItems.length > 0,
        lowCounterItems,
      }

    } catch (e) {
      console.error('generateBill error:', e)
      return { success: false, error: e.message }
    }
  })

  ipcMain.handle('billing:completePayment', (_, billId) => {
    const db = getDb();
    try {
      const billStmt = db.prepare('SELECT * FROM bills WHERE id = ?');
      billStmt.bind([billId]);
      billStmt.step();
      const bill = billStmt.getAsObject();
      billStmt.free();
      if (!bill) throw new Error('Bill not found');

      const orderStmt = db.prepare('SELECT table_id FROM orders WHERE id = ?');
      orderStmt.bind([bill.order_id]);
      orderStmt.step();
      const order = orderStmt.getAsObject();
      orderStmt.free();

      // Start transaction
      db.run('BEGIN TRANSACTION');

      try {
        const orderUpdateStmt = db.prepare(`
          UPDATE orders
          SET status = 'paid',
              updated_at = datetime('now','localtime')
          WHERE id = ?
        `);
        orderUpdateStmt.run(bill.order_id);
        orderUpdateStmt.free();

        const billUpdateStmt = db.prepare(`
          UPDATE bills
          SET paid_at = datetime('now','localtime')
          WHERE id = ?
        `);
        billUpdateStmt.run(billId);
        billUpdateStmt.free();

        if (order?.table_id) {
          const tableUpdateStmt = db.prepare(`
            UPDATE tables
            SET status = 'available'
            WHERE id = ?
          `);
          tableUpdateStmt.run(order.table_id);
          tableUpdateStmt.free();

          // Fetch updated table to return to frontend
          const updatedTableStmt = db.prepare(`
            SELECT * FROM tables WHERE id = ?
          `);
          updatedTableStmt.bind([order.table_id]);
          updatedTableStmt.step();
          const updatedTable = updatedTableStmt.getAsObject();
          updatedTableStmt.free();

          db.run('COMMIT');
          saveDb();
          return { success: true, table: updatedTable };
        }

        db.run('COMMIT');
        saveDb();
        return { success: true };
      } catch (txnError) {
        try { db.run('ROLLBACK') } catch(re) {}
        return { success: false, error: 'Failed to complete payment: ' + txnError.message };
      }
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('billing:getBill', (_, id) => {
    const db = getDb();
    const billStmt = db.prepare(`
      SELECT b.*, o.notes as order_notes, t.table_number, t.floor_name,
        u.name as cashier_name,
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

      // Build receipt HTML
      const receiptHTML = buildReceiptHTML(bill, paperSize, fontSize, footerText);

      // Load the HTML content
      await printWin.loadURL(
        `data:text/html;charset=utf-8,${
          encodeURIComponent(receiptHTML)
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
      return { success: true };

    } catch (err) {
      if (printWin) {
        try { printWin.close() } catch (_) {}
      }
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
    const restaurantName = restaurantNameStmt.getAsObject()?.value || 'Samindra Bar & Restaurant';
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

  ipcMain.handle('billing:collectKhata', (_, billId, collectedBy, collectionMethod) => {
    const db = getDb();
    try {
      db.prepare(`
        UPDATE bills
        SET
          khata_status = 'collected',
          collected_at = datetime('now','localtime'),
          collected_by = ?,
          collection_method = ?
        WHERE id = ?
          AND khata_status = 'pending'
      `).run(collectedBy, collectionMethod, billId);
      saveDb();
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('billing:getKhataSummary', () => {
    const db = getDb();

    const totalPendingStmt = db.prepare(`
      SELECT
        COUNT(*) as bill_count,
        COALESCE(SUM(grand_total), 0) as total_amount
      FROM bills
      WHERE khata_status = 'pending'
    `);
    totalPendingStmt.step();
    const totalPending = totalPendingStmt.getAsObject();
    totalPendingStmt.free();

    const byCustomerStmt = db.prepare(`
      SELECT
        COALESCE(khata_customer_name, 'Unknown') as customer,
        COUNT(*) as bill_count,
        SUM(grand_total) as total_amount,
        MIN(paid_at) as oldest_bill
      FROM bills
      WHERE khata_status = 'pending'
      GROUP BY khata_customer_name
      ORDER BY total_amount DESC
    `);
    const byCustomer = [];
    while (byCustomerStmt.step()) {
      byCustomer.push(byCustomerStmt.getAsObject());
    }
    byCustomerStmt.free();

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
      totalPending: totalPending?.total_amount || 0,
      pendingCount: totalPending?.bill_count || 0,
      byCustomer,
      recentlyCollected,
    };
  });

  ipcMain.handle('billing:getKitchenHistory', (_, dateFilter) => {
    const db = getDb();
    try {
      const date = dateFilter ||
        new Date().toISOString().split('T')[0];

      // Get all bills from today
      const billsStmt = db.prepare(`
        SELECT b.id, b.bill_number,
          b.grand_total, b.payment_method,
          b.paid_at, b.khata_status,
          b.khata_customer_name,
          o.id as order_id,
          t.table_number, t.floor_name
        FROM bills b
        JOIN orders o ON b.order_id = o.id
        JOIN tables t ON o.table_id = t.id
        WHERE date(b.paid_at) = date(?)
        ORDER BY b.paid_at DESC
      `);
      billsStmt.bind([date]);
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
      const date = dateFilter ||
        new Date().toISOString().split('T')[0];

      const billsStmt = db.prepare(`
        SELECT b.id, b.bill_number,
          b.grand_total, b.payment_method,
          b.paid_at, b.khata_status,
          b.khata_customer_name,
          o.id as order_id,
          t.table_number, t.floor_name
        FROM bills b
        JOIN orders o ON b.order_id = o.id
        JOIN tables t ON o.table_id = t.id
        WHERE date(b.paid_at) = date(?)
        ORDER BY b.paid_at DESC
      `);
      billsStmt.bind([date]);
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
      return bill || null;
    } catch (e) {
      return null;
    }
  });

  ipcMain.handle('billing:cancelBill', (_, billId) => {
    const db = getDb();
    try {
      // Get the bill to find the order
      const billStmt = db.prepare('SELECT order_id FROM bills WHERE id = ?');
      billStmt.bind([billId]);
      billStmt.step();
      const bill = billStmt.getAsObject();
      billStmt.free();

      if (!bill) {
        return { success: false, error: 'Bill not found' };
      }

      // Mark order as cancelled
      const orderStmt = db.prepare("UPDATE orders SET status='cancelled' WHERE id=?");
      orderStmt.run([bill.order_id]);
      orderStmt.free();

      saveDb();
      return { success: true };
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
      t.table_number, t.floor_name,
      u.name as cashier_name,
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

  return bill;
}

// Helper to build receipt HTML string
function buildReceiptHTML(bill, paperSize, fontSize = 'medium', footerText = '') {
  const widthMm = paperSize === '58mm' ? 52 : 72;
  const fontSizeMap = {
    'small': paperSize === '58mm' ? '8px' : '10px',
    'medium': paperSize === '58mm' ? '10px' : '12px',
    'large': paperSize === '58mm' ? '12px' : '14px'
  };
  const baseFontSize = fontSizeMap[fontSize] || fontSizeMap['medium'];
  const customFooter = footerText.trim() || 'Thank you for visiting! ** Please visit again **';

  const itemRows = (bill.items || []).map(item => `
    <tr>
      <td style="word-break:break-word;padding:1px 2px">
        ${item.item_name}
      </td>
      <td style="text-align:center;padding:1px 2px;
        white-space:nowrap">
        ${item.quantity}
      </td>
      <td style="text-align:right;padding:1px 2px;
        white-space:nowrap">
        ${Number(item.unit_price).toFixed(0)}
      </td>
      <td style="text-align:right;padding:1px 2px;
        white-space:nowrap">
        ${Number(item.total).toFixed(0)}
      </td>
    </tr>
  `).join('');

  return `<!DOCTYPE html>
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
  .divider-dash { border-top: 1px dashed #000;
    margin: 4px 0; }
  .divider-solid { border-top: 1px solid #000;
    margin: 4px 0; }
  table { width: 100%; border-collapse: collapse;
    font-size: ${baseFontSize}; }
  .row-space { display: flex;
    justify-content: space-between;
    margin-bottom: 2px; }
  .total-row { font-size: calc(${baseFontSize} + 2px); font-weight: 700; }
</style>
</head>
<body>

<div class="center bold" style="font-size:14px;
  text-transform:uppercase;margin-bottom:4px">
  ${bill.restaurant_name || 'Samindra Bar & Restaurant'}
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

<div class="divider-dash"></div>

<div class="row-space">
  <span>Bill No:</span>
  <span class="bold">${bill.bill_number}</span>
</div>
<div class="row-space">
  <span>Table:</span>
  <span>${bill.table_number || 'Takeaway'}</span>
</div>
<div class="row-space">
  <span>Date:</span>
  <span>${new Date(bill.paid_at).toLocaleString('en-IN',{
    day:'2-digit', month:'2-digit', year:'numeric',
    hour:'2-digit', minute:'2-digit', hour12:true
  })}</span>
</div>
<div class="row-space">
  <span>Cashier:</span>
  <span>${bill.cashier_name || 'Staff'}</span>
</div>

<div class="divider-dash"></div>

<table>
  <thead>
    <tr style="font-weight:700; border-bottom:1px solid #000">
      <th style="text-align:left;padding:2px">Item</th>
      <th style="text-align:center;padding:2px">Qty</th>
      <th style="text-align:right;padding:2px">Rate</th>
      <th style="text-align:right;padding:2px">Amt</th>
    </tr>
  </thead>
  <tbody>${itemRows}</tbody>
</table>

<div class="divider-solid"></div>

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
${bill.food_gst_amount > 0
  ? `<div class="row-space" style="font-size:10px">
       <span>Food GST (${bill.food_gst_percent}%)</span>
       <span>Rs.${Number(bill.food_gst_amount).toFixed(2)}
       </span>
     </div>` : ''}
${bill.liquor_excise_amount > 0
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

<div class="divider-solid"></div>

<div class="row-space total-row">
  <span>TOTAL</span>
  <span>Rs.${Number(bill.grand_total).toFixed(2)}</span>
</div>
<div class="row-space">
  <span>Payment</span>
  <span style="text-transform:uppercase;font-weight:600">
    ${bill.payment_method}
  </span>
</div>

<div class="divider-dash" style="margin-top:8px"></div>

<div class="center" style="margin:6px 0;font-size:10px">
  ${customFooter.split('\n').map(line => `<div>${line}</div>`).join('')}
</div>

</body>
</html>`;
}

module.exports = { registerBillingHandlers };
