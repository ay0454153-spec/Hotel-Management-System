// electron/ipc/auth.js
const { ipcMain } = require('electron');
const bcrypt = require('bcryptjs');
const { getDb, saveDb } = require('../../database/db');

function registerAuthHandlers() {
  ipcMain.handle('auth:isSetupComplete', () => {
    const db = getDb();
    const stmt = db.prepare("SELECT value FROM settings WHERE key='setup_complete'");
    let row = null;
    if (stmt.step()) {
      row = stmt.getAsObject();
    }
    stmt.free();
    return row?.value === 'true';
  });

  ipcMain.handle('auth:setup', async (_, data) => {
    const db = getDb();
    const { restaurantName, address, phone, email, gstin,
            ownerName, ownerEmail, ownerPassword,
            foodGst, liquorGst, currency } = data;

    // Validate
    if (!restaurantName || !ownerName || !ownerEmail || !ownerPassword) {
      return { success: false, error: 'Required fields missing' };
    }

    // Check email not already used
    const existingStmt = db.prepare('SELECT id FROM users WHERE email=?');
    existingStmt.bind([ownerEmail]);
    let existing = null;
    if (existingStmt.step()) {
      existing = existingStmt.getAsObject();
    }
    existingStmt.free();
    if (existing && existing.id) return { success: false, error: 'Email already exists' };

    const hash = bcrypt.hashSync(ownerPassword, 10);

    try {
      // Create owner user
      const userStmt = db.prepare(
        'INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)'
      );
      userStmt.run([ownerName, ownerEmail, hash, 'owner']);
      const userId = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
      userStmt.free();

      // Save settings
      const setStmt = db.prepare('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, datetime("now","localtime"))');
      const settingsPairs = [
        ['restaurant_name', restaurantName],
        ['restaurant_address', address || ''],
        ['restaurant_phone', phone || ''],
        ['restaurant_email', email || ''],
        ['restaurant_gstin', gstin || ''],
        ['food_gst_percent', String(foodGst || 5)],
        ['liquor_gst_percent', String(liquorGst || 28)],
        ['currency_symbol', currency || '₹'],
        ['setup_complete', 'true'],
      ];
      for (const [k, v] of settingsPairs) {
        setStmt.run([k, v]);
      }
      setStmt.free();

      saveDb();

      const userStmt2 = db.prepare('SELECT id, name, email, role FROM users WHERE id=?');
      userStmt2.bind([userId]);
      let user = null;
      if (userStmt2.step()) {
        user = userStmt2.getAsObject();
      }
      userStmt2.free();

      return { success: true, user };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('auth:login', async (_, { email, password }) => {
    const db = getDb();
    const stmt = db.prepare('SELECT * FROM users WHERE email=? AND is_active=1');
    stmt.bind([email]);
    let user = null;
    if (stmt.step()) {
      user = stmt.getAsObject();
    }
    stmt.free();
    if (!user) return { success: false, error: 'Invalid email or password' };

    const valid = bcrypt.compareSync(password, user.password_hash);
    if (!valid) return { success: false, error: 'Invalid email or password' };

    return {
      success: true,
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
    };
  });

  ipcMain.handle('auth:loginWithPin', async (_, { userId, pin }) => {
    const db = getDb();
    const stmt = db.prepare('SELECT * FROM users WHERE id=? AND is_active=1');
    stmt.bind([userId]);
    let user = null;
    if (stmt.step()) {
      user = stmt.getAsObject();
    }
    stmt.free();
    if (!user || !user.id) return { success: false, error: 'User not found' };

    if (!user.pin) return { success: false, error: 'PIN not set. Please login with password.' };
    if (user.pin !== pin) return { success: false, error: 'Incorrect PIN' };

    return {
      success: true,
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
    };
  });

  ipcMain.handle('auth:setPin', async (_, { userId, pin }) => {
    const db = getDb();
    if (!pin || pin.length !== 4 || !/^\d{4}$/.test(pin)) {
      return { success: false, error: 'PIN must be exactly 4 digits' };
    }

    const stmt = db.prepare('UPDATE users SET pin=? WHERE id=?');
    stmt.run([pin, userId]);
    stmt.free();
    saveDb();

    return { success: true };
  });

  // Self-service recovery: forgot PIN → prove ownership with the account
  // password, then set a new PIN. No email infra — password IS the proof.
  ipcMain.handle('auth:resetPin', async (_, { email, password, pin }) => {
    const db = getDb();
    if (!pin || !/^\d{4}$/.test(pin)) {
      return { success: false, error: 'PIN must be exactly 4 digits' };
    }
    const stmt = db.prepare('SELECT * FROM users WHERE email=? AND is_active=1');
    stmt.bind([email]);
    let user = null;
    if (stmt.step()) user = stmt.getAsObject();
    stmt.free();
    if (!user || !user.id) return { success: false, error: 'Invalid email or password' };
    if (!bcrypt.compareSync(password, user.password_hash)) {
      return { success: false, error: 'Invalid email or password' };
    }
    const up = db.prepare('UPDATE users SET pin=? WHERE id=?');
    up.run([pin, user.id]);
    up.free();
    saveDb();
    return { success: true };
  });

  // Password reset — two call shapes share this channel:
  //   {email, pin, password}        — verified: current PIN proves ownership
  //                                   (PinScreen "Forgot password" flow)
  //   {email, newPassword, newPin?} — email-only (Login.jsx flow). Pre-login
  //                                   recovery for a local POS: physical
  //                                   access is the trust boundary, same as
  //                                   the unauthenticated setPin.
  ipcMain.handle('auth:resetPassword', async (_, data) => {
    const { email, pin, password, newPassword, newPin } = data || {};
    const db = getDb();

    // Verified path — PinScreen proves the account PIN, then sets a password.
    if (pin !== undefined || password !== undefined) {
      if (!password || String(password).length < 4) {
        return { success: false, error: 'Password must be at least 4 characters' };
      }
      const stmt = db.prepare('SELECT * FROM users WHERE email=? AND is_active=1');
      stmt.bind([email]);
      let user = null;
      if (stmt.step()) user = stmt.getAsObject();
      stmt.free();
      if (!user || !user.id || !user.pin || user.pin !== pin) {
        return { success: false, error: 'Invalid email or PIN' };
      }
      const hash = bcrypt.hashSync(String(password), 10);
      const up = db.prepare('UPDATE users SET password_hash=? WHERE id=?');
      up.run([hash, user.id]);
      up.free();
      saveDb();
      return { success: true };
    }

    // Email-only path — Login.jsx forgot-password form.
    if (!email || !newPassword || String(newPassword).length < 6) {
      return { success: false, error: 'Email and a new password (min 6 chars) are required' };
    }
    if (newPin && !/^\d{4}$/.test(String(newPin))) {
      return { success: false, error: 'PIN must be exactly 4 digits' };
    }
    const stmt = db.prepare('SELECT id FROM users WHERE email=? AND is_active=1');
    stmt.bind([email]);
    let user = null;
    if (stmt.step()) user = stmt.getAsObject();
    stmt.free();
    if (!user || !user.id) return { success: false, error: 'No active account found for that email' };

    const hash = bcrypt.hashSync(String(newPassword), 10);
    try {
      if (newPin) {
        const u = db.prepare('UPDATE users SET password_hash=?, pin=? WHERE id=?');
        u.run([hash, String(newPin), user.id]);
        u.free();
      } else {
        const u = db.prepare('UPDATE users SET password_hash=? WHERE id=?');
        u.run([hash, user.id]);
        u.free();
      }
      saveDb();
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('auth:hasPin', (_, { userId }) => {
    const db = getDb();
    const stmt = db.prepare('SELECT pin FROM users WHERE id=? AND is_active=1');
    stmt.bind([userId]);
    let pin = null;
    if (stmt.step()) {
      pin = stmt.getAsObject().pin;
    }
    stmt.free();
    return { hasPin: !!pin };
  });

  ipcMain.handle('auth:getActiveUsers', () => {
    const db = getDb();
    const stmt = db.prepare('SELECT id, name, role, pin FROM users WHERE is_active=1 ORDER BY name');
    const users = [];
    while (stmt.step()) {
      const row = stmt.getAsObject();
      users.push({
        id: row.id,
        name: row.name,
        role: row.role,
        has_pin: !!row.pin
      });
    }
    stmt.free();
    return { success: true, users };
  });

  ipcMain.handle('auth:checkSession', async (_, { userId }) => {
    const db = getDb();
    const stmt = db.prepare('SELECT id, is_active FROM users WHERE id=?');
    stmt.bind([userId]);
    let user = null;
    if (stmt.step()) {
      user = stmt.getAsObject();
    }
    stmt.free();
    if (!user || !user.id) return { success: false, valid: false };
    if (!user.is_active) return { success: false, valid: false };
    return { success: true, valid: true };
  });
}

module.exports = { registerAuthHandlers };
