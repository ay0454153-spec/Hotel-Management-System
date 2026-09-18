// electron/ipc/customers.js — customer records for the POS picker.
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');

function allRows(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const out = [];
  while (stmt.step()) out.push(stmt.getAsObject());
  stmt.free();
  return out;
}

function registerCustomerHandlers() {
  ipcMain.handle('customers:search', (_, query) => {
    const db = getDb();
    try {
      const q = `%${String(query || '').trim()}%`;
      return allRows(db,
        `SELECT id, name, phone, address, permit_holder, permit_number
         FROM customers
         WHERE name LIKE ? OR phone LIKE ?
         ORDER BY name LIMIT 25`,
        [q, q]
      );
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('customers:list', () => {
    const db = getDb();
    try {
      return allRows(db,
        'SELECT id, name, phone, address, permit_holder, permit_number FROM customers ORDER BY name LIMIT 200'
      );
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('customers:create', (_, data) => {
    const db = getDb();
    try {
      const name = String(data?.name || '').trim();
      if (!name) return { success: false, error: 'Customer name required' };
      db.run(
        'INSERT INTO customers (name, phone, address, permit_holder, permit_number, notes) VALUES (?, ?, ?, ?, ?, ?)',
        [name, data.phone || '', data.address || '', data.permit_holder ? 1 : 0, data.permit_number || null, data.notes || '']
      );
      const id = allRows(db, 'SELECT last_insert_rowid() as id')[0].id;
      saveDb();
      return { success: true, id, customer: allRows(db, 'SELECT * FROM customers WHERE id = ?', [id])[0] };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('customers:update', (_, id, data) => {
    const db = getDb();
    try {
      db.run(
        "UPDATE customers SET name=?, phone=?, address=?, permit_holder=?, permit_number=?, notes=?, updated_at=datetime('now','localtime') WHERE id=?",
        [data.name || '', data.phone || '', data.address || '', data.permit_holder ? 1 : 0, data.permit_number || null, data.notes || '', id]
      );
      saveDb();
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('customers:getById', (_, id) => {
    const db = getDb();
    try {
      return allRows(db,
        'SELECT id, name, phone, address, permit_holder, permit_number, notes, is_active, created_at FROM customers WHERE id = ?',
        [id]
      )[0] || null;
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // Customer history — all bills + their payments for one customer.
  // outstanding = grand_total − SUM(completed payments); grand_total immutable.
  ipcMain.handle('customers:history', (_, id) => {
    const db = getDb();
    try {
      const bills = allRows(db,
        `SELECT b.id, b.bill_number, b.grand_total, b.paid_at, b.payment_method,
                b.khata_status, b.is_voided, b.customer_id,
                COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.bill_id = b.id AND p.status = 'completed'), 0) as collected
         FROM bills b
         WHERE b.customer_id = ?
         ORDER BY b.paid_at DESC`,
        [id]
      );
      for (const b of bills) {
        b.outstanding = Math.max(0, Number(b.grand_total) - Number(b.collected));
        b.payments = allRows(db,
          "SELECT id, amount, method, status, created_at, completed_at FROM payments WHERE bill_id = ? ORDER BY created_at",
          [b.id]
        );
      }
      return { success: true, bills };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });
}

module.exports = { registerCustomerHandlers };
