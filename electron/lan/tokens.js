// electron/lan/tokens.js
// Host-issued LAN session tokens. A LAN login (password or PIN) mints one;
// every /api/invoke then carries it as a Bearer token. Held in memory only —
// a host restart simply means clients log in again. Sliding 12h TTL with a
// 7-day absolute cap.
const crypto = require('crypto');

const SLIDING_TTL_MS = 12 * 60 * 60 * 1000;
const ABSOLUTE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const sessions = new Map(); // token -> {userId, name, role, clientName, deviceId, created, lastSeen}

function issue(user, clientName = null, deviceId = null) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  sessions.set(token, {
    userId: user.id, name: user.name, role: user.role,
    clientName, deviceId, created: now, lastSeen: now,
  });
  return token;
}

function resolve(token) {
  const s = token && sessions.get(token);
  if (!s) return null;
  const now = Date.now();
  if (now - s.lastSeen > SLIDING_TTL_MS || now - s.created > ABSOLUTE_TTL_MS) {
    sessions.delete(token);
    return null;
  }
  s.lastSeen = now;
  return s;
}

function revoke(token) { if (token) sessions.delete(token); }

// Kill every live session belonging to a device — called when the owner
// revokes the device so its tokens die instantly, not on next request.
function revokeDevice(deviceId) {
  if (!deviceId) return 0;
  let n = 0;
  for (const [tok, s] of sessions) {
    if (s.deviceId === deviceId) { sessions.delete(tok); n++; }
  }
  return n;
}

function count() { return sessions.size; }
function _clear() { sessions.clear(); } // tests

module.exports = { issue, resolve, revoke, revokeDevice, count, _clear };
