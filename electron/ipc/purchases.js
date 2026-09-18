// electron/ipc/purchases.js
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');
const { PurchaseService } = require('../../services/commercial/PurchaseService');

function registerPurchasesHandlers() {
  // Suppliers
  ipcMain.handle('purchases:getSuppliers', () => {
    const db = getDb();
    const stmt = db.prepare('SELECT * FROM suppliers ORDER BY name');
    const suppliers = [];
    while (stmt.step()) {
      suppliers.push(stmt.getAsObject());
    }
    stmt.free();
    return suppliers;
  });

  ipcMain.handle('purchases:addSupplier', (_, data) => {
    const db = getDb();
    try {
      const stmt = db.prepare(
        'INSERT INTO suppliers (name, phone, email, address, gstin, scm_party_code, district) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      stmt.run([data.name, data.phone || '', data.email || '', data.address || '', data.gstin || '', data.scm_party_code || null, data.district || null]);
      const id = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
      stmt.free();
      saveDb();
      return { success: true, id };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Purchases
  ipcMain.handle('purchases:getAll', () => {
    const db = getDb();
    const stmt = db.prepare(`
      SELECT p.*, s.name as supplier_name
      FROM purchases p
      LEFT JOIN suppliers s ON p.supplier_id=s.id
      ORDER BY p.created_at DESC
    `);
    const purchases = [];
    while (stmt.step()) {
      purchases.push(stmt.getAsObject());
    }
    stmt.free();
    return purchases;
  });

  ipcMain.handle('purchases:getById', (_, id) => {
    const db = getDb();
    const purchaseStmt = db.prepare(`
      SELECT p.*, s.name as supplier_name, s.phone as supplier_phone, s.gstin as supplier_gstin
      FROM purchases p LEFT JOIN suppliers s ON p.supplier_id=s.id WHERE p.id=?
    `);
    purchaseStmt.bind([id]);
    purchaseStmt.step();
    const purchase = purchaseStmt.getAsObject();
    purchaseStmt.free();
    if (!purchase || !purchase.id) return null;
    const itemsStmt = db.prepare('SELECT * FROM purchase_items WHERE purchase_id=?');
    itemsStmt.bind([id]);
    const items = [];
    while (itemsStmt.step()) {
      items.push(itemsStmt.getAsObject());
    }
    itemsStmt.free();
    purchase.items = items;
    return purchase;
  });

  ipcMain.handle('purchases:create', (_, data) => {
    const db = getDb();
    const purchaseService = new PurchaseService(db);
    const {
      supplier_id,
      invoice_number,
      tp_number,
      tp_date,
      invoice_date,
      due_date,
      items,
      notes,
      status,
      created_by,
      manual_tp_no,
      received_date,
      inward_no,
      inward_date,
      paid_amount,
      discount_amount,
      tcs_percent,
      extra_charges,
      transporter_name,
      transporter_address,
      transporter_route,
      vehicle_no,
      driver_name,
      driver_mobile,
      driver_license,
      transporter_city,
    } = data;
    let purchaseId = null;
    try {
      const subtotal = items.reduce((s, i) => s + (i.total_amount || 0), 0);
      const tax_amount = items.reduce((s, i) => s + (i.quantity * i.rate * (i.tax_percent || 0) / 100), 0);
      const total = subtotal;

      // Atomic: purchase + items + (optional) confirmation all commit or none do.
      db.run('BEGIN');
      db._inTx = true;
      try {
        const pStmt = db.prepare(`
          INSERT INTO purchases (supplier_id, invoice_number, tp_number, tp_date, invoice_date, due_date, subtotal, tax_amount, total_amount, status, notes, created_by,
            manual_tp_no, received_date, inward_no, inward_date, paid_amount, discount_amount, tcs_percent, extra_charges,
            transporter_name, transporter_address, transporter_route, vehicle_no, driver_name, driver_mobile, driver_license, transporter_city)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        pStmt.run([
          supplier_id,
          invoice_number || '',
          tp_number || '',
          tp_date || '',
          invoice_date,
          due_date || '',
          subtotal,
          tax_amount,
          total,
          'draft',
          notes || '',
          created_by,
          manual_tp_no || null,
          received_date || null,
          inward_no || null,
          inward_date || null,
          paid_amount || 0,
          discount_amount || 0,
          tcs_percent || 0,
          extra_charges || 0,
          transporter_name || null,
          transporter_address || null,
          transporter_route || null,
          vehicle_no || null,
          driver_name || null,
          driver_mobile || null,
          driver_license || null,
          transporter_city || null,
        ]);
        purchaseId = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
        pStmt.free();

        const iStmt = db.prepare(`
          INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount, tp_no, qty_cases, batch_no, mfg_month, mrp)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const item of items) {
          iStmt.run([purchaseId, item.inventory_item_id || null, item.item_name, item.quantity, item.unit || 'units', item.rate, item.tax_percent || 0, item.total_amount,
            item.tp_no || null, item.qty_cases ?? null, item.batch_no || null, item.mfg_month || null, item.mrp ?? null]);
        }
        iStmt.free();

        // V2: confirmation routes through PurchaseService -> StockService (store_stock + IN movements).
        if (status === 'confirmed') {
          purchaseService.confirmPurchase(purchaseId);
        } else if (status === 'paid') {
          // V1 compat: non-stock status only.
          db.run("UPDATE purchases SET status='paid' WHERE id=?", [purchaseId]);
        }

        db.run('COMMIT');
        db._inTx = false;
      } catch (inner) {
        try { db.run('ROLLBACK'); } catch (_) {}
        db._inTx = false;
        throw inner;
      }

      saveDb();
      return { success: true, id: purchaseId };
    } catch (e) { return { success: false, error: e.message, code: e.code }; }
  });

  ipcMain.handle('purchases:updateStatus', (_, id, status, userId) => {
    const db = getDb();
    const purchaseService = new PurchaseService(db);
    try {
      if (status === 'confirmed') {
        // V2: atomic confirm via PurchaseService -> StockService.addToStore
        purchaseService.confirmPurchase(id);
      } else if (status === 'cancelled') {
        // V2: atomic cancel via PurchaseService -> ReversalService -> StockService
        purchaseService.cancelConfirmedPurchase(id);
      } else if (status === 'paid') {
        // V1 compat: non-stock status transition, only from confirmed.
        const purchaseStmt = db.prepare('SELECT status FROM purchases WHERE id=?');
        purchaseStmt.bind([id]);
        const hasRow = purchaseStmt.step();
        const purchase = hasRow ? purchaseStmt.getAsObject() : null;
        purchaseStmt.free();
        if (!purchase) throw new Error('Purchase not found');
        if (purchase.status !== 'confirmed') {
          throw new Error(`Cannot mark '${purchase.status}' purchase as paid`);
        }
        db.run("UPDATE purchases SET status='paid' WHERE id=?", [id]);
      } else {
        throw new Error(`Invalid purchase status transition to '${status}'`);
      }

      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message, code: e.code }; }
  });

  ipcMain.handle('purchases:delete', (_, id) => {
    const db = getDb();
    const purchaseService = new PurchaseService(db);
    try {
      // V2: only draft purchases may be hard-deleted; confirmed/paid/cancelled preserve accounting history.
      purchaseService.deletePurchase(id);
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message, code: e.code }; }
  });

  ipcMain.handle('purchases:updateTp', (_, id, tpNumber, tpDate) => {
    const db = getDb();
    try {
      const stmt = db.prepare('UPDATE purchases SET tp_number=?, tp_date=? WHERE id=?');
      stmt.run([tpNumber || '', tpDate || '', id]);
      stmt.free();
      saveDb();
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });
}

module.exports = { registerPurchasesHandlers };
