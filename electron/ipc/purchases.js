// electron/ipc/purchases.js
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');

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
        'INSERT INTO suppliers (name, phone, email, address, gstin) VALUES (?, ?, ?, ?, ?)'
      );
      stmt.run([data.name, data.phone || '', data.email || '', data.address || '', data.gstin || '']);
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
    } = data;
    try {
      const subtotal = items.reduce((s, i) => s + (i.total_amount || 0), 0);
      const tax_amount = items.reduce((s, i) => s + (i.quantity * i.rate * (i.tax_percent || 0) / 100), 0);
      const total = subtotal;

      const pStmt = db.prepare(`
        INSERT INTO purchases (supplier_id, invoice_number, tp_number, tp_date, invoice_date, due_date, subtotal, tax_amount, total_amount, status, notes, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        status || 'draft',
        notes || '',
        created_by,
      ]);
      const purchaseId = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
      pStmt.free();

      const iStmt = db.prepare(`
        INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const item of items) {
        iStmt.run([purchaseId, item.inventory_item_id || null, item.item_name, item.quantity, item.unit || 'units', item.rate, item.tax_percent || 0, item.total_amount]);
      }
      iStmt.free();

      // If confirmed, update inventory
      if (status === 'confirmed') {
        for (const item of items) {
          if (item.inventory_item_id) {
            const invStmt = db.prepare("UPDATE inventory_items SET current_stock=current_stock+?, updated_at=datetime('now','localtime') WHERE id=?");
            invStmt.run([item.quantity, item.inventory_item_id]);
            invStmt.free();
            const moveStmt = db.prepare("INSERT INTO stock_movements (inventory_item_id, movement_type, quantity, reference_type, reference_id, notes, created_by) VALUES (?,?,?,?,?,?,?)");
            const ref = tp_number || invoice_number || purchaseId;
            moveStmt.run([item.inventory_item_id, 'in', item.quantity, 'purchase', purchaseId, `Purchase ${ref}`, created_by]);
            moveStmt.free();
          }
        }
      }

      saveDb();
      return { success: true, id: purchaseId };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('purchases:updateStatus', (_, id, status, userId) => {
    const db = getDb();
    try {
      const purchaseStmt = db.prepare('SELECT * FROM purchases WHERE id=?');
      purchaseStmt.bind([id]);
      purchaseStmt.step();
      const purchase = purchaseStmt.getAsObject();
      purchaseStmt.free();
      if (!purchase || !purchase.id) throw new Error('Purchase not found');

      const updateStmt = db.prepare('UPDATE purchases SET status=? WHERE id=?');
      updateStmt.run([status, id]);
      updateStmt.free();

      // On confirm, update inventory
      if (status === 'confirmed' && purchase.status === 'draft') {
        const itemsStmt = db.prepare('SELECT * FROM purchase_items WHERE purchase_id=?');
        itemsStmt.bind([id]);
        const items = [];
        while (itemsStmt.step()) {
          items.push(itemsStmt.getAsObject());
        }
        itemsStmt.free();
        for (const item of items) {
          if (item.inventory_item_id) {
            const invStmt = db.prepare("UPDATE inventory_items SET current_stock=current_stock+?, updated_at=datetime('now','localtime') WHERE id=?");
            invStmt.run([item.quantity, item.inventory_item_id]);
            invStmt.free();
            const moveStmt = db.prepare("INSERT INTO stock_movements (inventory_item_id, movement_type, quantity, reference_type, reference_id, notes, created_by) VALUES (?,?,?,?,?,?,?)");
            const ref = purchase.tp_number || purchase.invoice_number || id;
            moveStmt.run([item.inventory_item_id, 'in', item.quantity, 'purchase', id, `Purchase confirmed ${ref}`, userId]);
            moveStmt.free();
          }
        }
      }

      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('purchases:delete', (_, id) => {
    const db = getDb();
    try {
      const stmt = db.prepare('DELETE FROM purchases WHERE id=?');
      stmt.run([id]);
      stmt.free();
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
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
