// electron/ipc/users.js
const { ipcMain } = require('electron');
const bcrypt = require('bcryptjs');
const { getDb, saveDb } = require('../../database/db');

function registerUsersHandlers() {
  ipcMain.handle('users:getAll', () => {
    const db = getDb();
    const stmt = db.prepare('SELECT id, name, email, role, is_active, created_at FROM users ORDER BY created_at');
    const users = [];
    while (stmt.step()) {
      users.push(stmt.getAsObject());
    }
    stmt.free();
    return users;
  });

  ipcMain.handle('users:add', async (_, data) => {
    const db = getDb();
    const { name, email, password, role, pin } = data;
    if (!name || !email || !password) return { success: false, error: 'Required fields missing' };
    if (pin && !/^\d{4}$/.test(pin)) return { success: false, error: 'PIN must be exactly 4 digits' };
    const existingStmt = db.prepare('SELECT id FROM users WHERE email=?');
    existingStmt.bind([email]);
    const existing = existingStmt.getAsObject();
    existingStmt.free();
    if (existing && existing.id) return { success: false, error: 'Email already exists' };
    try {
      const hash = bcrypt.hashSync(password, 10);
      const stmt = db.prepare('INSERT INTO users (name, email, password_hash, role, pin) VALUES (?, ?, ?, ?, ?)');
      stmt.run([name, email, hash, role || 'cashier', pin || null]);
      const id = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
      stmt.free();
      saveDb();
      return { success: true, id };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('users:update', async (_, id, data) => {
    const db = getDb();
    try {
      if (data.password) {
        const hash = bcrypt.hashSync(data.password, 10);
        const stmt = db.prepare('UPDATE users SET name=?, email=?, password_hash=?, role=? WHERE id=?');
        stmt.run([data.name, data.email, hash, data.role, id]);
        stmt.free();
      } else {
        const stmt = db.prepare('UPDATE users SET name=?, email=?, role=? WHERE id=?');
        stmt.run([data.name, data.email, data.role, id]);
        stmt.free();
      }
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('users:toggleActive', (_, id) => {
    const db = getDb();
    // Cannot deactivate if only owner
    const userStmt = db.prepare('SELECT role, is_active FROM users WHERE id=?');
    userStmt.bind([id]);
    const user = userStmt.getAsObject();
    userStmt.free();
    if (!user || !user.id) return { success: false, error: 'User not found' };
    if (user.role === 'owner') {
      const ownerCountStmt = db.prepare("SELECT COUNT(*) as cnt FROM users WHERE role='owner' AND is_active=1");
      const ownerCount = ownerCountStmt.getAsObject();
      ownerCountStmt.free();
      if (ownerCount.cnt <= 1 && user.is_active === 1) {
        return { success: false, error: 'Cannot deactivate the only owner account' };
      }
    }
    const updateStmt = db.prepare('UPDATE users SET is_active=? WHERE id=?');
    updateStmt.run([user.is_active ? 0 : 1, id]);
    updateStmt.free();
    saveDb();
    return { success: true, newState: user.is_active ? 0 : 1 };
  });

  ipcMain.handle('users:resetPassword', async (_, id, newPassword) => {
    const db = getDb();
    try {
      const hash = bcrypt.hashSync(newPassword, 10);
      const stmt = db.prepare('UPDATE users SET password_hash=? WHERE id=?');
      stmt.run([hash, id]);
      stmt.free();
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });
}

module.exports = { registerUsersHandlers };
