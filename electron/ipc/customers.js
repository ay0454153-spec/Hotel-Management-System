// electron/ipc/customers.js — customer records for the POS picker.
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');
const { visClause } = require('../utils/ledger');
const { deniedFor } = require('../utils/guard');

function allRows(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const out = [];
  while (stmt.step()) out.push(stmt.getAsObject());
  stmt.free();
  return out;
}

// True only when BOTH the customers.group_id column and the customer_groups
// table exist (post-migration-27). Pre-27 DBs skip all group references.
function hasGroupSchema(db) {
  const col = (() => {
    const s = db.prepare('PRAGMA table_info(customers)');
    let f = false; while (s.step()) { if (s.getAsObject().name === 'group_id') f = true; } s.free(); return f;
  })();
  if (!col) return false;
  const t = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='customer_groups'");
  const ok = t.step(); t.free(); return ok;
}

// Validate a group assignment: group_id must be NULL or reference an ACTIVE
// customer_groups row. Returns the normalized value or throws.
function normalizeGroupId(db, groupId) {
  if (groupId === undefined) return undefined; // not provided — leave unchanged
  if (groupId === null || groupId === '' ) return null; // explicit unassign
  const id = Number(groupId);
  if (!Number.isInteger(id) || id <= 0) throw new Error('Invalid group');
  const g = allRows(db, 'SELECT id, is_active FROM customer_groups WHERE id = ?', [id])[0];
  if (!g) throw new Error('Group not found');
  if (!g.is_active) throw new Error('Cannot assign to an inactive group');
  return id;
}

function registerCustomerHandlers() {
  ipcMain.handle('customers:search', (_, query) => {
    const db = getDb();
    try {
      const gs = hasGroupSchema(db);
      const q = `%${String(query || '').trim()}%`;
      return allRows(db,
        `SELECT c.id, c.name, c.phone, c.address, c.permit_holder, c.permit_number,
                ${gs ? 'c.group_id, g.name as group_name' : 'NULL as group_id, NULL as group_name'}
         FROM customers c
         ${gs ? 'LEFT JOIN customer_groups g ON c.group_id = g.id' : ''}
         WHERE c.name LIKE ? OR c.phone LIKE ?
         ORDER BY c.name LIMIT 25`,
        [q, q]
      );
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('customers:list', () => {
    const db = getDb();
    try {
      const gs = hasGroupSchema(db);
      return allRows(db,
        `SELECT c.id, c.name, c.phone, c.address, c.permit_holder, c.permit_number, c.is_active,
                ${gs ? 'c.group_id, g.name as group_name' : 'NULL as group_id, NULL as group_name'}
         FROM customers c
         ${gs ? 'LEFT JOIN customer_groups g ON c.group_id = g.id' : ''}
         ORDER BY c.name`
      );
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('customers:create', (_, data) => {
    const deny = deniedFor('customers:create');
    if (deny) return deny;
    const db = getDb();
    try {
      const name = String(data?.name || '').trim();
      if (!name) return { success: false, error: 'Customer name required' };
      const gs = hasGroupSchema(db);
      const groupId = gs ? normalizeGroupId(db, data?.group_id) : undefined;
      if (gs) {
        db.run(
          'INSERT INTO customers (name, phone, address, permit_holder, permit_number, notes, group_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [name, data.phone || '', data.address || '', data.permit_holder ? 1 : 0, data.permit_number || null, data.notes || '', groupId === undefined ? null : groupId]
        );
      } else {
        db.run(
          'INSERT INTO customers (name, phone, address, permit_holder, permit_number, notes) VALUES (?, ?, ?, ?, ?, ?)',
          [name, data.phone || '', data.address || '', data.permit_holder ? 1 : 0, data.permit_number || null, data.notes || '']
        );
      }
      const id = allRows(db, 'SELECT last_insert_rowid() as id')[0].id;
      saveDb();
      return { success: true, id, customer: allRows(db, 'SELECT * FROM customers WHERE id = ?', [id])[0] };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('customers:update', (_, id, data) => {
    const deny = deniedFor('customers:update');
    if (deny) return deny;
    const db = getDb();
    try {
      const gs = hasGroupSchema(db);
      const groupId = gs ? normalizeGroupId(db, data?.group_id) : undefined;
      // Preserve-on-omit: a partial caller must not blank fields it didn't
      // send (e.g. a group-only update would otherwise wipe name/phone).
      const keepStmt = db.prepare('SELECT * FROM customers WHERE id=?');
      keepStmt.bind([id]);
      const keep = keepStmt.step() ? keepStmt.getAsObject() : null;
      keepStmt.free();
      if (!keep || !keep.id) return { success: false, error: 'Customer not found' };
      const pick = (k, fb) => data[k] !== undefined ? data[k] : keep[k] ?? fb;
      const sets = [
        'name=?', 'phone=?', 'address=?', 'permit_holder=?', 'permit_number=?', 'notes=?'
      ];
      const params = [
        pick('name', '') || '', pick('phone', '') || '', pick('address', '') || '',
        data.permit_holder !== undefined ? (data.permit_holder ? 1 : 0) : (keep.permit_holder || 0),
        pick('permit_number', null) || null, pick('notes', '') || ''
      ];
      // group_id only touched when explicitly provided — NULL unassigns,
      // a valid id assigns, and omitting the key leaves it unchanged.
      if (groupId !== undefined) {
        sets.push('group_id=?');
        params.push(groupId);
      }
      if (data?.is_active !== undefined) {
        sets.push('is_active=?');
        params.push(data.is_active ? 1 : 0);
      }
      sets.push("updated_at=datetime('now','localtime')");
      params.push(id);
      db.run(`UPDATE customers SET ${sets.join(', ')} WHERE id=?`, params);
      saveDb();
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('customers:getById', (_, id) => {
    const db = getDb();
    try {
      const gs = hasGroupSchema(db);
      return allRows(db,
        `SELECT c.id, c.name, c.phone, c.address, c.permit_holder, c.permit_number, c.notes, c.is_active, c.created_at,
                ${gs ? 'c.group_id, g.name as group_name' : 'NULL as group_id, NULL as group_name'}
         FROM customers c
         ${gs ? 'LEFT JOIN customer_groups g ON c.group_id = g.id' : ''}
         WHERE c.id = ?`,
        [id]
      )[0] || null;
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // Customer history — all bills + their payments for one customer.
  // outstanding = grand_total − SUM(completed payments); grand_total immutable.
  ipcMain.handle('customers:history', (_, id) => {
    const deny = deniedFor('customers:history');
    if (deny) return deny;
    const db = getDb();
    try {
      const bills = allRows(db,
        `SELECT b.id, b.bill_number, b.grand_total, b.paid_at, b.payment_method,
                b.khata_status, b.is_voided, b.customer_id,
                COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.bill_id = b.id AND p.status = 'completed'), 0) as collected
         FROM bills b
         WHERE b.customer_id = ? ${visClause(db, 'bills', 'b')}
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
