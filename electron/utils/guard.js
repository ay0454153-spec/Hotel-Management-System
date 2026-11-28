// electron/utils/guard.js
// Capability checks for privileged IPC operations. Resolves the acting user
// from the main-process session (electron/utils/session.js), reads the
// role/permission the op requires from the declarative ops registry
// (electron/ipc/operations.js), and returns a handler-shaped denial when the
// actor lacks it.
//
// Two layers:
//   deniedFor(channel) — role or per-user permission check. Channels with an
//     OPS `perm` key resolve the actor's effective permission
//     (0=denied, 1=allowed, 2=allowed+PIN) from users.permissions; channels
//     with only `roles` behave exactly as before.
//   permGate(channel, pin, scope) — deniedFor PLUS owner-PIN verification for
//     keys the owner PIN-flagged (override=2) or marked alwaysPin.
//     Returns { code:'PIN_REQUIRED' } when a PIN is needed but wasn't
//     supplied, so the renderer can prompt and retry with one.

const { getActor } = require('./session');
const { getOpPolicy } = require('../ipc/operations');
const { PERM_DEFS, resolveUserPerm } = require('./permKeys');
const { requireOwnerPin, requireTxnPin } = require('./pinGuard');

// Actor's effective permission value for a key — reads users.permissions
// fresh per call so access edits apply without waiting for re-login. The
// session actor carries only id/role; the row lookup is one indexed read.
function effectivePerm(actor, key) {
  if (!actor) return 0;
  if (actor.role === 'owner') return 1;
  try {
    const { getDb } = require('../../database/db');
    const db = getDb();
    const stmt = db.prepare('SELECT role, permissions FROM users WHERE id=?');
    stmt.bind([actor.id]);
    const row = stmt.step() ? stmt.getAsObject() : null;
    stmt.free();
    // Missing row or pre-v106 schema: fall back to the session role's preset
    // (never widens beyond the role baseline — just avoids silent denies on
    // legacy DBs and deleted-user edge cases).
    return resolveUserPerm(row || { role: actor.role }, key);
  } catch (_) {
    return resolveUserPerm({ role: actor.role }, key);
  }
}

// Return a denial object when the current actor may not run `channel`,
// otherwise null. Denials are plain objects so handlers can `return deny`.
//
// Precedence: when a channel declares `perm`, the resolved effective
// permission is authoritative — the Access drawer's preset/overrides are the
// single source of truth, so a preset elevation (cashier → manager) or a
// per-key grant genuinely works end-to-end. `roles` applies only to channels
// that declare no perm key. `perm` may be an array — the actor passes when
// ANY listed key allows (shared reads feeding more than one screen).
function deniedFor(channel) {
  const policy = getOpPolicy(channel);
  if (!policy || (!policy.roles && !policy.perm)) return null; // open op
  const actor = getActor();
  if (!actor) {
    return { success: false, code: 'NOT_AUTHENTICATED', error: 'Sign in required for this action' };
  }
  if (policy.perm) {
    const keys = Array.isArray(policy.perm) ? policy.perm : [policy.perm];
    if (keys.every(k => effectivePerm(actor, k) === 0)) {
      return { success: false, code: 'FORBIDDEN', error: 'Insufficient permission for this action' };
    }
    return null;
  }
  if (policy.roles && !policy.roles.includes(actor.role)) {
    return { success: false, code: 'FORBIDDEN', error: 'Insufficient permission for this action' };
  }
  return null;
}

// deniedFor + owner-PIN enforcement for PIN-gated features. Use in handlers
// for pinCapable channels that take a trailing `pin` argument. alwaysPin
// keys keep their own requireOwnerPin call in the handler — permGate serves
// the flagged (override=2) path. Order: permission first (can't attempt),
// then PIN (owner authorization at the point of use).
function permGate(channel, pin, scope) {
  const deny = deniedFor(channel);
  if (deny) return deny;
  const policy = getOpPolicy(channel);
  const key = policy && (Array.isArray(policy.perm) ? policy.perm[0] : policy.perm);
  if (!key) return null;
  const def = PERM_DEFS[key];
  if (!def) return null;
  const actor = getActor();
  const eff = effectivePerm(actor, key);
  const needsPin = def.alwaysPin || eff === 2;
  if (!needsPin) return null;
  if (!pin) {
    return { success: false, code: 'PIN_REQUIRED', error: 'Owner approval required for this action' };
  }
  const { getDb } = require('../../database/db');
  const gate = requireTxnPin(getDb(), pin, scope || key);
  if (!gate.ok) return { success: false, error: gate.error, lockedFor: gate.lockedFor };
  // PIN-flagged access used — trace it: which action, who at the terminal,
  // and which PIN approved it (shared txn PIN vs an owner login PIN).
  try {
    const { writeAudit } = require('./audit');
    writeAudit(getDb(), {
      actorId: actor?.id ?? null, actorName: actor?.name ?? null,
      action: 'pin_use', entityType: 'perm',
      entityLabel: scope || key,
      detail: gate.txn ? 'shared transaction PIN' : `owner PIN — ${gate.owner?.name || 'owner'}`,
    });
  } catch (_) { /* audit never breaks the gate */ }
  return null;
}

// Convenience: is there an authenticated actor with one of `roles`?
function actorHasRole(...roles) {
  const actor = getActor();
  return !!actor && roles.includes(actor.role);
}

// Convenience: actor's effective value (0/1/2) for a permission key — for
// handlers that branch on PIN-flagged access rather than deny outright.
function actorPerm(key) {
  return effectivePerm(getActor(), key);
}

module.exports = { deniedFor, permGate, actorHasRole, actorPerm, effectivePerm };
