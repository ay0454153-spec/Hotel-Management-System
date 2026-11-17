// electron/ipc/auth.js
const { ipcMain } = require('electron');
const bcrypt = require('bcryptjs');
const { getDb, saveDb } = require('../../database/db');
const { setActor, getActor, clearActor } = require('../utils/session');
const { hashPin, verifyPin } = require('../utils/pinCrypto');
const { pinThrottleCheck, pinThrottleFail, pinThrottleReset } = require('../utils/pinGuard');
const { actorHasRole } = require('../utils/guard');
const { resolvePermsMap } = require('../utils/permKeys');

// Resolved effective-permission map for the session user — shipped to the
// renderer so route/sidebar/button gating needs no IPC round-trips. Server
// gates never trust it (they re-read users.permissions per call).
function sessionPerms(user) {
  try { return resolvePermsMap({ role: user.role, permissions: user.permissions }); }
  catch (_) { return {}; }
}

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
    // One-time initializer — after setup_complete this channel must not be a
    // way to mint a new owner account (same class of hole as checkSession).
    const doneStmt = db.prepare("SELECT value FROM settings WHERE key='setup_complete'");
    let doneRow = null;
    if (doneStmt.step()) doneRow = doneStmt.getAsObject();
    doneStmt.free();
    if (doneRow?.value === 'true') {
      return { success: false, error: 'Setup already completed' };
    }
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

      setActor(user);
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

    const sessionUser = { id: user.id, name: user.name, email: user.email, role: user.role, perms: sessionPerms(user) };
    try {
      const { hasColumn } = require('../utils/ledger');
      if (hasColumn(db, 'staff', 'user_id')) {
        const st = db.prepare('SELECT id FROM staff WHERE user_id=? AND is_active=1 LIMIT 1');
        st.bind([user.id]);
        if (st.step()) sessionUser.staff_id = st.getAsObject().id;
        st.free();
      }
    } catch (_) { /* staff link optional */ }
    setActor(sessionUser);
    return { success: true, user: sessionUser };
  });

  ipcMain.handle('auth:loginWithPin', async (evt, { userId, pin }) => {
    const db = getDb();
    // Per-user + per-device throttle scope: a brute-force/lockout against one
    // account or one phone can no longer freeze every waiter AND the cashier
    // (the old global 'pin_login' scope was a LAN-wide DoS). LAN handlers get
    // __deviceId/__ip in the pseudo-event; desktop callers get 'local'.
    const deviceKey = (evt && evt.__lan)
      ? String(evt.__deviceId || evt.__ip || 'lan')
      : 'local';
    const scope = `pin_login:u${userId}:${deviceKey}`;
    // Second, device-independent scope: X-Device-Id is client-supplied, so a
    // per-device throttle alone lets an attacker mint a fresh 5-attempt window
    // per invented device id. This per-account scope caps brute force at
    // 5 tries/30s regardless of how the request is labelled.
    const userScope = `pin_login_user:u${userId}`;
    const lockedFor = Math.max(pinThrottleCheck(scope), pinThrottleCheck(userScope));
    if (lockedFor > 0) {
      return { success: false, error: `Too many attempts. Try again in ${lockedFor}s`, lockedFor };
    }
    const stmt = db.prepare('SELECT * FROM users WHERE id=? AND is_active=1');
    stmt.bind([userId]);
    let user = null;
    if (stmt.step()) {
      user = stmt.getAsObject();
    }
    stmt.free();
    if (!user || !user.id) return { success: false, error: 'User not found' };

    if (!user.pin) return { success: false, error: 'PIN not set. Please login with password.' };
    // verifyPin accepts bcrypt hashes (post-v61) AND legacy plaintext rows.
    if (!verifyPin(user.pin, pin)) {
      pinThrottleFail(scope);
      pinThrottleFail(userScope);
      return { success: false, error: 'Incorrect PIN' };
    }
    pinThrottleReset(scope);
    pinThrottleReset(userScope);

    const sessionUser = { id: user.id, name: user.name, email: user.email, role: user.role, perms: sessionPerms(user) };
    try {
      const { hasColumn } = require('../utils/ledger');
      if (hasColumn(db, 'staff', 'user_id')) {
        const st = db.prepare('SELECT id FROM staff WHERE user_id=? AND is_active=1 LIMIT 1');
        st.bind([user.id]);
        if (st.step()) sessionUser.staff_id = st.getAsObject().id;
        st.free();
      }
    } catch (_) { /* staff link optional */ }
    setActor(sessionUser);
    return { success: true, user: sessionUser };
  });

  ipcMain.handle('auth:setPin', async (_, { userId, pin }) => {
    const db = getDb();
    if (!pin || pin.length !== 4 || !/^\d{4}$/.test(pin)) {
      return { success: false, error: 'PIN must be exactly 4 digits' };
    }
    // Setting a PIN on someone else's account is credential forgery — only
    // the signed-in user themself, or an owner/manager, may do it. (First-run
    // setup sets the actor to the fresh owner, so that path stays open.)
    const actor = getActor();
    if (!actor || (actor.id !== userId && !actorHasRole('owner', 'manager'))) {
      return { success: false, code: 'FORBIDDEN', error: 'Not allowed to set PIN for this user' };
    }

    const stmt = db.prepare('UPDATE users SET pin=? WHERE id=?');
    stmt.run([hashPin(pin), userId]);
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
    const scope = 'pin_reset';
    const lockedFor = pinThrottleCheck(scope);
    if (lockedFor > 0) {
      return { success: false, error: `Too many attempts. Try again in ${lockedFor}s`, lockedFor };
    }
    const stmt = db.prepare('SELECT * FROM users WHERE email=? AND is_active=1');
    stmt.bind([email]);
    let user = null;
    if (stmt.step()) user = stmt.getAsObject();
    stmt.free();
    if (!user || !user.id) return { success: false, error: 'Invalid email or password' };
    if (!bcrypt.compareSync(password, user.password_hash)) {
      pinThrottleFail(scope);
      return { success: false, error: 'Invalid email or password' };
    }
    pinThrottleReset(scope);
    const up = db.prepare('UPDATE users SET pin=? WHERE id=?');
    up.run([hashPin(pin), user.id]);
    up.free();
    saveDb();
    return { success: true };
  });

  // Self-service recovery: forgot password → prove ownership with the account
  // PIN, then set a new password.
  ipcMain.handle('auth:resetPassword', async (_, { email, pin, password }) => {
    const db = getDb();
    if (!password || String(password).length < 4) {
      return { success: false, error: 'Password must be at least 4 characters' };
    }
    const stmt = db.prepare('SELECT * FROM users WHERE email=? AND is_active=1');
    stmt.bind([email]);
    let user = null;
    if (stmt.step()) user = stmt.getAsObject();
    stmt.free();
    const scope = 'pwd_reset';
    const lockedFor = pinThrottleCheck(scope);
    if (lockedFor > 0) {
      return { success: false, error: `Too many attempts. Try again in ${lockedFor}s`, lockedFor };
    }
    if (!user || !user.id) return { success: false, error: 'Invalid email or PIN' };
    if (!user.pin || !verifyPin(user.pin, pin)) {
      pinThrottleFail(scope);
      return { success: false, error: 'Invalid email or PIN' };
    }
    pinThrottleReset(scope);
    const hash = bcrypt.hashSync(String(password), 10);
    const up = db.prepare('UPDATE users SET password_hash=? WHERE id=?');
    up.run([hash, user.id]);
    up.free();
    saveDb();
    return { success: true };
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

  // auth:checkSession removed — it let the renderer restore ANY userId as
  // the capability actor with no proof, which made every role gate cosmetic.
  // No renderer calls it: fresh launch always requires login (App.jsx), idle
  // resume goes through loginWithPin, and the actor survives renderer reloads
  // in main-process memory.

  // Fresh perm map for the current actor — a session saved before the
  // permissions column existed (or edited since) re-syncs through this.
  ipcMain.handle('auth:getMyPerms', () => {
    const actor = getActor();
    if (!actor) return { success: false, error: 'NOT_AUTHENTICATED' };
    try {
      const db = getDb();
      const stmt = db.prepare('SELECT role, permissions FROM users WHERE id=?');
      stmt.bind([actor.id]);
      const row = stmt.step() ? stmt.getAsObject() : null;
      stmt.free();
      return { success: true, perms: resolvePermsMap(row || { role: actor.role }) };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // Clears the main-process actor. Renderer logout also clears localStorage;
  // this is the main-process half so gated ops stop honoring a stale role.
  ipcMain.handle('auth:logout', () => {
    clearActor();
    return { success: true };
  });
}

module.exports = { registerAuthHandlers };
