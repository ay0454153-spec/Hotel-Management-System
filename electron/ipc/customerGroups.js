// electron/ipc/customerGroups.js — organizational grouping for Khata customers.
// Groups carry NO balance/payment/bill data — membership is a nullable
// customers.group_id link; all totals are derived at runtime.
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');
const { deniedFor } = require('../utils/guard');

function allRows(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const out = [];
  while (stmt.step()) out.push(stmt.getAsObject());
  stmt.free();
  return out;
}

function oneRow(db, sql, params = []) {
  return allRows(db, sql, params)[0] || null;
}

function registerCustomerGroupHandlers() {
  // All groups (active + inactive) with member counts — for the manager UI.
  ipcMain.handle('customerGroups:list', () => {
    const db = getDb();
    try {
      return allRows(db,
        `SELECT g.id, g.name, g.is_active, g.created_at, g.updated_at,
                (SELECT COUNT(*) FROM customers c WHERE c.group_id = g.id AND c.is_active = 1) as customer_count
         FROM customer_groups g
         ORDER BY g.is_active DESC, g.name`
      );
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // Active groups only — for assignment pickers / filters.
  ipcMain.handle('customerGroups:listActive', () => {
    const db = getDb();
    try {
      return allRows(db,
        'SELECT id, name FROM customer_groups WHERE is_active = 1 ORDER BY name'
      );
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('customerGroups:create', (_, data) => {
    const deny = deniedFor('customerGroups:create');
    if (deny) return deny;
    const db = getDb();
    try {
      const name = String(data?.name || '').trim();
      if (!name) return { success: false, error: 'Group name required' };
      // Reject an exact-name duplicate among active groups (case-insensitive).
      const dup = oneRow(db,
        'SELECT id FROM customer_groups WHERE LOWER(name) = LOWER(?) AND is_active = 1',
        [name]
      );
      if (dup) return { success: false, error: 'A group with this name already exists', code: 'DUPLICATE_GROUP' };
      db.run('INSERT INTO customer_groups (name) VALUES (?)', [name]);
      const id = oneRow(db, 'SELECT last_insert_rowid() as id').id;
      saveDb();
      return { success: true, id, group: oneRow(db, 'SELECT * FROM customer_groups WHERE id = ?', [id]) };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // Rename and/or change status. Never touches customers/bills/payments.
  ipcMain.handle('customerGroups:update', (_, id, data) => {
    const deny = deniedFor('customerGroups:update');
    if (deny) return deny;
    const db = getDb();
    try {
      const existing = oneRow(db, 'SELECT id FROM customer_groups WHERE id = ?', [id]);
      if (!existing) return { success: false, error: 'Group not found' };
      const name = data?.name !== undefined ? String(data.name).trim() : null;
      if (name !== null && !name) return { success: false, error: 'Group name required' };
      if (name !== null) {
        const dup = oneRow(db,
          'SELECT id FROM customer_groups WHERE LOWER(name) = LOWER(?) AND is_active = 1 AND id != ?',
          [name, id]
        );
        if (dup) return { success: false, error: 'A group with this name already exists', code: 'DUPLICATE_GROUP' };
      }
      const isActive = data?.is_active !== undefined ? (data.is_active ? 1 : 0) : null;
      db.run(
        `UPDATE customer_groups SET
           name = COALESCE(?, name),
           is_active = COALESCE(?, is_active),
           updated_at = datetime('now','localtime')
         WHERE id = ?`,
        [name, isActive, id]
      );
      saveDb();
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // Deactivate: hidden from filters/pickers; members keep their link.
  ipcMain.handle('customerGroups:deactivate', (_, id) => {
    const deny = deniedFor('customerGroups:deactivate');
    if (deny) return deny;
    const db = getDb();
    try {
      db.run("UPDATE customer_groups SET is_active = 0, updated_at = datetime('now','localtime') WHERE id = ?", [id]);
      saveDb();
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('customerGroups:reactivate', (_, id) => {
    const deny = deniedFor('customerGroups:reactivate');
    if (deny) return deny;
    const db = getDb();
    try {
      db.run("UPDATE customer_groups SET is_active = 1, updated_at = datetime('now','localtime') WHERE id = ?", [id]);
      saveDb();
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });
}

module.exports = { registerCustomerGroupHandlers };
