// electron/lan/devices.js
// Registry of LAN clients (phones running the PWA, client-mode desktops).
// Every successful LAN login upserts a row keyed by the client's stable
// X-Device-Id header. The revoked Set is cached in memory — every /api/invoke
// consults it before dispatch, so a revoke kills the device on its very next
// request without a per-request DB hit.
const revokedSet = new Set();
let loaded = false;

function getDb() { return require('../../database/db').getDb(); }

function loadRevoked() {
  revokedSet.clear();
  try {
    const db = getDb();
    const stmt = db.prepare('SELECT device_id FROM lan_devices WHERE revoked = 1');
    while (stmt.step()) revokedSet.add(String(stmt.getAsObject().device_id));
    stmt.free();
    loaded = true;
  } catch (_) { /* pre-v64 schema — table may not exist yet */ }
}

function isRevoked(deviceId) {
  if (!deviceId) return false;
  if (!loaded) loadRevoked();
  return revokedSet.has(String(deviceId));
}

// Called at login mint time — insert or refresh the row for this device.
function register(deviceId, { label = '', userId = null, ip = '' } = {}) {
  if (!deviceId) return;
  try {
    const db = getDb();
    const stmt = db.prepare(
      `INSERT INTO lan_devices (device_id, label, first_user_id, last_seen, last_user_id, last_ip)
       VALUES (?, ?, ?, datetime('now','localtime'), ?, ?)
       ON CONFLICT(device_id) DO UPDATE SET
         label = CASE WHEN excluded.label != '' THEN excluded.label ELSE lan_devices.label END,
         last_seen = datetime('now','localtime'),
         last_user_id = excluded.last_user_id,
         last_ip = excluded.last_ip`);
    stmt.run([String(deviceId), String(label || ''), userId, userId, String(ip || '')]);
    stmt.free();
    const { saveDb } = require('../../database/db');
    saveDb();
  } catch (e) { console.log('lan_devices register failed:', e.message); }
}

function list() {
  try {
    const db = getDb();
    const stmt = db.prepare(
      `SELECT d.*, u1.name AS first_user_name, u2.name AS last_user_name, u3.name AS revoked_by_name
       FROM lan_devices d
       LEFT JOIN users u1 ON d.first_user_id = u1.id
       LEFT JOIN users u2 ON d.last_user_id = u2.id
       LEFT JOIN users u3 ON d.revoked_by = u3.id
       ORDER BY d.last_seen DESC`);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    stmt.free();
    return rows;
  } catch (_) { return []; }
}

function revoke(deviceId, byUserId) {
  const db = getDb();
  const stmt = db.prepare(
    `UPDATE lan_devices SET revoked = 1, revoked_at = datetime('now','localtime'), revoked_by = ?
     WHERE device_id = ?`);
  stmt.run([byUserId || null, String(deviceId)]);
  const changed = db.getRowsModified ? db.getRowsModified() : 1;
  stmt.free();
  if (!changed) return false;
  revokedSet.add(String(deviceId));
  const { saveDb } = require('../../database/db');
  saveDb();
  return true;
}

function unrevoke(deviceId) {
  const db = getDb();
  const stmt = db.prepare(
    `UPDATE lan_devices SET revoked = 0, revoked_at = NULL, revoked_by = NULL WHERE device_id = ?`);
  stmt.run([String(deviceId)]);
  const changed = db.getRowsModified ? db.getRowsModified() : 0;
  stmt.free();
  if (changed) revokedSet.delete(String(deviceId));
  return !!changed;
}

module.exports = { isRevoked, register, list, revoke, unrevoke, loadRevoked };
