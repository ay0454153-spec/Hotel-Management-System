// electron/lan/policy.js
// LAN dispatch policy. The authoritative allow/deny list is the OPS table in
// electron/ipc/operations.js (`lan:true` = safe to expose, `lan:false` =
// host-local: dialogs, printers, file pickers, destructive ops, credential
// writes). Unregistered channels default to lan:false → denied.
//
//   PUBLIC    — reachable before login (PIN pad data, license check, login)
//   deniedRole— OPS `roles` enforced by the dispatcher on the session actor
//   ACTOR_ARG — positions/keys carrying "who is acting", overwritten with the
//               session's userId. ONLY acting-user fields — never target ids
//               (auth:setPin.userId, users:update id stay untouched).
const { getOpPolicy } = require('../ipc/operations');
const { resolveUserPerm } = require('../utils/permKeys');

// Pre-auth channels. A few are lan:false in OPS because they are "host-local
// concepts", but a LAN client legitimately needs them to boot: its AppLoader
// asks the HOST whether setup is done and whether the license is active.
const PUBLIC = new Set([
  'auth:isSetupComplete',
  'auth:getActiveUsers',
  'auth:hasPin',
  'auth:login',
  'auth:loginWithPin',   // waiter PWA signs in by PIN; throttled server-side
  'license:getStatus',
  'license:getMachineId',
  // Table-QR guest ordering — the phone holding a table QR never logs in.
  // These handlers validate the per-table HMAC token themselves and resolve
  // prices/routing server-side; they can only read the menu + submit/read a
  // request for the token's own table.
  'guest:tableInfo',
  'guest:menu',
  'guest:order',
  'guest:status',
]);

function isPublic(channel) {
  return PUBLIC.has(channel);
}

function isAllowed(channel) {
  if (PUBLIC.has(channel)) return true;
  return getOpPolicy(channel).lan === true;
}

// Roles the ops registry assigns the channel, applied to the SESSION role
// (not whatever the request claims). null/absent = any authenticated user.
function deniedRole(channel, session) {
  const policy = getOpPolicy(channel);
  if (!session) return null;
  // Precedence mirrors guard.js deniedFor: a declared `perm` is authoritative
  // (preset/overrides in the Access drawer are the source of truth — a preset
  // elevation or per-key grant works over LAN too); `roles` applies only to
  // channels without a perm key. `perm` may be an array — ANY-of allows.
  const { roles, perm } = policy;
  if (!perm) {
    if (roles && !roles.includes(session.role)) {
      return `Forbidden: requires ${roles.join('/')}`;
    }
    return null;
  }
  if (session.role === 'owner') return null;
  const keys = Array.isArray(perm) ? perm : [perm];
  try {
    const { getDb } = require('../../database/db');
    const db = getDb();
    const stmt = db.prepare('SELECT role, permissions FROM users WHERE id=?');
    stmt.bind([session.userId]);
    const row = stmt.step() ? stmt.getAsObject() : null;
    stmt.free();
    const base = row || { role: session.role };
    if (keys.every(k => resolveUserPerm(base, k) === 0)) {
      return `Forbidden: missing permission ${keys[0]}`;
    }
  } catch (_) {
    // DB hiccup (e.g. pre-v106 schema without the permissions column) —
    // resolve against the session role's preset rather than fail open.
    if (keys.every(k => resolveUserPerm({ role: session.role }, k) === 0)) {
      return `Forbidden: missing permission ${keys[0]}`;
    }
  }
  return null;
}

// Acting-user identity fields, per channel. `objKey` = key inside the object
// arg at argIndex; bare argIndex = the arg itself is the actor id; `coerce:
// 'preserveType'` keeps the arg's original type (string -> session name,
// number -> session userId) because collectKhata records a name string.
const ACTOR_ARG = {
  'orders:create':        { argIndex: 0, objKey: 'user_id' },
  'billing:generateBill': { argIndex: 0, objKey: 'user_id' },
  'transfers:create':     { argIndex: 0, objKey: 'created_by' },
  'expenses:create':      { argIndex: 0, objKey: 'created_by' },
  'shifts:open':          { argIndex: 0, objKey: 'opened_by' },
  'shifts:close':         { argIndex: 1, objKey: 'closed_by' },
  'bar:create':           { argIndex: 0, objKey: 'bartender_id' },
  'inventory:zeroAll':    { argIndex: 1 },
  'expenses:updateStatus':{ argIndex: 2 },
  'billing:collectKhata': { argIndex: 1, coerce: 'preserveType' },
};

// Returns a NEW args array with acting-user identity replaced by the
// session's. Never mutates the incoming args.
function applyActorArgs(channel, args, session) {
  const rule = ACTOR_ARG[channel];
  if (!rule || !session) return args;
  const out = args.slice();
  const i = rule.argIndex;
  if (i >= out.length) return args;
  if (rule.objKey) {
    const obj = out[i];
    if (obj && typeof obj === 'object') {
      const next = { ...obj, [rule.objKey]: session.userId };
      // Waiter sessions also force served_by — phones cannot spoof another waiter.
      if (channel === 'orders:create' && session.role === 'waiter') {
        next.served_by = session.userId;
      }
      out[i] = next;
    }
    return out;
  }
  if (rule.coerce === 'preserveType' && typeof out[i] === 'string') {
    out[i] = session.name || String(session.userId);
  } else {
    out[i] = session.userId;
  }
  return out;
}

module.exports = { isPublic, isAllowed, deniedRole, applyActorArgs, PUBLIC };
