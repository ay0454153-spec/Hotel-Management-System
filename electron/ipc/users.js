// electron/ipc/users.js
const { ipcMain } = require('electron');
const bcrypt = require('bcryptjs');
const { getDb, saveDb } = require('../../database/db');
const { deniedFor, actorHasRole } = require('../utils/guard');
const { hashPin } = require('../utils/pinCrypto');
const { PERM_LIST, PERM_DEFS, ROLE_ORDER, isValidPreset, isValidOverride } = require('../utils/permKeys');
const { emitChanged } = require('../utils/events');

// Write handlers broadcast service-changed on success — staff edits reach
// every screen/LAN client instantly.
const handleWrite = (channel, fn) => ipcMain.handle(channel, async (e, ...args) => {
  const r = await fn(e, ...args);
  if (r == null || r.success !== false) emitChanged('service-changed');
  return r;
});

// v112 added users.phone — guard so SCHEMA-only test DBs (no migration run)
// don't crash on the column.
function usersHasPhone(db) {
  try {
    return (db.exec('PRAGMA table_info(users)')[0]?.values || []).some(c => c[1] === 'phone')
  } catch (_) { return false }
}
// v108 added users.permissions. Live DBs occasionally drift (file restored or
// copied across installs while user_version already reads >=108) — the column
// is then missing and every SELECT that names it throws. ensurePermissionsColumn
// runs the same idempotent ALTER the migration does; if the ALTER itself fails
// the caller falls back to a permissions-free query instead of crashing.
function usersHasPermissions(db) {
  try {
    return (db.exec('PRAGMA table_info(users)')[0]?.values || []).some(c => c[1] === 'permissions')
  } catch (_) { return false }
}
function ensurePermissionsColumn(db) {
  if (usersHasPermissions(db)) return true
  try { db.run('ALTER TABLE users ADD COLUMN permissions TEXT') } catch (_) { return false }
  return usersHasPermissions(db)
}
// Contact field — digits, +, spaces, dashes, parens; 20 chars max.
const cleanPhone = (v) => String(v == null ? '' : v).replace(/[^\d+\-\s()]/g, '').trim().slice(0, 20)

function registerUsersHandlers() {
  ipcMain.handle('users:getAll', () => {
    const deny = deniedFor('users:getAll');
    if (deny) return deny;
    const db = getDb();
    const hasPerms = ensurePermissionsColumn(db);
    const stmt = db.prepare(`SELECT id, name, email, role, is_active, created_at${hasPerms ? ', permissions' : ''}${usersHasPhone(db) ? ', phone' : ''} FROM users ORDER BY created_at`);
    const users = [];
    while (stmt.step()) {
      users.push(stmt.getAsObject());
    }
    stmt.free();
    return users;
  });

  // Roster-lite for task/table assignment pickers — deliberately NOT users:getAll.
  // getAll is gated by the Users-screen admin perm, so trimming a manager's
  // access blanked every roster picker while the waiters stayed in the DB.
  // This returns only what a picker needs; any signed-in staff role may read it.
  ipcMain.handle('users:listStaff', () => {
    const deny = deniedFor('users:listStaff');
    if (deny) return deny;
    const db = getDb();
    const stmt = db.prepare('SELECT id, name, role, is_active FROM users ORDER BY name');
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    stmt.free();
    return rows;
  });

  handleWrite('users:add', async (_, data) => {
    const deny = deniedFor('users:add');
    if (deny) return deny;
    const db = getDb();
    const { name, email, password, role, pin } = data;
    const phone = cleanPhone(data.phone);
    // Email OR mobile — at least one contact (v115 made email nullable).
    if (!name || !password || (!email && !phone)) return { success: false, error: 'Name, password, and email or mobile number are required' };
    if (pin && !/^\d{4}$/.test(pin)) return { success: false, error: 'PIN must be exactly 4 digits' };
    // Role is allowlisted — a caller may never mint arbitrary role strings.
    const allowedRoles = ['owner', 'manager', 'cashier', 'kitchen', 'bar', 'waiter'];
    if (role && !allowedRoles.includes(role)) {
      return { success: false, error: 'Invalid role' };
    }
    // Email uniqueness only applies when an email was given — NULL emails are
    // all distinct under UNIQUE, so phone-only staff never collide.
    if (email) {
      const existingStmt = db.prepare('SELECT id FROM users WHERE email=?');
      existingStmt.bind([email]);
      const existing = existingStmt.getAsObject();
      existingStmt.free();
      if (existing && existing.id) return { success: false, error: 'Email already exists' };
    }
    try {
      const hash = bcrypt.hashSync(password, 10);
      const hasPhone = usersHasPhone(db);
      const stmt = db.prepare(hasPhone
        ? 'INSERT INTO users (name, email, password_hash, role, pin, phone) VALUES (?, ?, ?, ?, ?, ?)'
        : 'INSERT INTO users (name, email, password_hash, role, pin) VALUES (?, ?, ?, ?, ?)');
      stmt.run(hasPhone
        ? [name, email || null, hash, role || 'cashier', pin ? hashPin(pin) : null, phone]
        : [name, email || null, hash, role || 'cashier', pin ? hashPin(pin) : null]);
      const id = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
      stmt.free();
      saveDb();
      return { success: true, id };
    } catch (e) { return { success: false, error: e.message }; }
  });

  handleWrite('users:update', async (_, id, data) => {
    const deny = deniedFor('users:update');
    if (deny) return deny;
    const db = getDb();
    try {
      // Preserve-on-omit: a caller sending only { password } or only { role }
      // must not NULL the other columns.
      const hasPhone = usersHasPhone(db);
      const keepStmt = db.prepare(`SELECT name, email, role${hasPhone ? ', phone' : ''} FROM users WHERE id=?`);
      keepStmt.bind([id]);
      const keep = keepStmt.step() ? keepStmt.getAsObject() : null;
      keepStmt.free();
      if (!keep || !keep.name) return { success: false, error: 'User not found' };
      const name = data.name !== undefined ? data.name : keep.name;
      // Empty email → NULL (UNIQUE-distinct; '' would collide with other blanks)
      const email = data.email !== undefined ? (String(data.email).trim() || null) : keep.email;
      const phone = data.phone !== undefined ? cleanPhone(data.phone) : (keep.phone || '');
      const allowedRoles = ['owner', 'manager', 'cashier', 'kitchen', 'bar', 'waiter'];
      if (data.role !== undefined && !allowedRoles.includes(data.role)) {
        return { success: false, error: 'Invalid role' };
      }
      const role = data.role !== undefined ? data.role : keep.role;
      // Role change re-baselines the stored preset to the new role — the
      // owner's overrides survive, the stale preset doesn't.
      if (role !== keep.role && role !== 'owner' && keep.role !== 'owner') {
        try {
          const pStmt = db.prepare('SELECT permissions FROM users WHERE id=?');
          pStmt.bind([id]);
          const prow = pStmt.step() ? pStmt.getAsObject() : null;
          pStmt.free();
          if (prow?.permissions) {
            const p = JSON.parse(prow.permissions);
            p.preset = role;
            db.run('UPDATE users SET permissions=? WHERE id=?', [JSON.stringify(p), id]);
          }
        } catch (_) { /* malformed permissions — leave as-is */ }
      }
      const phoneSet = hasPhone ? ', phone=?' : '';
      const phoneArg = hasPhone ? [phone] : [];
      if (data.password) {
        const hash = bcrypt.hashSync(data.password, 10);
        const stmt = db.prepare(`UPDATE users SET name=?, email=?, password_hash=?, role=?${phoneSet} WHERE id=?`);
        stmt.run([name, email, hash, role, ...phoneArg, id]);
        stmt.free();
      } else {
        const stmt = db.prepare(`UPDATE users SET name=?, email=?, role=?${phoneSet} WHERE id=?`);
        stmt.run([name, email, role, ...phoneArg, id]);
        stmt.free();
      }
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  handleWrite('users:toggleActive', (_, id) => {
    const deny = deniedFor('users:toggleActive');
    if (deny) return deny;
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

  // Permission catalog for the Access drawer — keys + labels + role presets.
  // Any signed-in user may read it (the drawer is owner-gated anyway and the
  // catalog holds no secrets); writes are strictly owner.
  ipcMain.handle('users:getPermissionCatalog', () => {
    const deny = deniedFor('users:getPermissionCatalog');
    if (deny) return deny;
    const presets = {};
    for (const role of ROLE_ORDER) {
      presets[role] = {};
      for (const d of PERM_LIST) presets[role][d.key] = d.perms[ROLE_ORDER.indexOf(role)] || 0;
    }
    return { keys: PERM_LIST, presets, roleOrder: ROLE_ORDER };
  });

  // Save a user's access overrides. Owner-only, and the target can never be
  // an owner account or the acting user themselves (self-lockout guard).
  handleWrite('users:setPermissions', (_, userId, payload = {}) => {
    const deny = deniedFor('users:setPermissions');
    if (deny) return deny;
    if (!actorHasRole('owner')) {
      return { success: false, code: 'FORBIDDEN', error: 'Owner sign-in required to edit access' };
    }
    const db = getDb();
    const { getActor } = require('../utils/session');
    const actor = getActor();
    const target = db.prepare('SELECT id, role FROM users WHERE id=?');
    target.bind([userId]);
    const row = target.step() ? target.getAsObject() : null;
    target.free();
    if (!row) return { success: false, error: 'User not found' };
    if (row.role === 'owner') return { success: false, error: 'Owner access is always full' };
    if (actor && actor.id === row.id) return { success: false, error: 'You cannot edit your own access' };
    const preset = String(payload.preset || row.role || 'cashier');
    if (!isValidPreset(preset)) return { success: false, error: 'Invalid preset' };
    const overrides = {};
    for (const [k, v] of Object.entries(payload.overrides || {})) {
      if (PERM_DEFS[k] && isValidOverride(v)) overrides[k] = v;
    }
    if (!ensurePermissionsColumn(db)) {
      return { success: false, error: 'users.permissions column unavailable on this database' };
    }
    try {
      db.run('UPDATE users SET permissions=? WHERE id=?',
        [JSON.stringify({ preset, overrides }), row.id]);
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  handleWrite('users:resetPassword', async (_, id, newPassword) => {
    const deny = deniedFor('users:resetPassword');
    if (deny) return deny;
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
