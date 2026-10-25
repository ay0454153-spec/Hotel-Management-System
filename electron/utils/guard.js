// electron/utils/guard.js
// Capability checks for privileged IPC operations. Resolves the acting user
// from the main-process session (electron/utils/session.js — set by
// auth:login / auth:loginWithPin / auth:checkSession / auth:setup), reads the
// role the op requires from the declarative ops registry
// (electron/ipc/operations.js), and returns a handler-shaped denial when the
// actor lacks the role. Operations without a capability requirement are
// unaffected.
//
// Phase 0 scope: a small, curated set of truly privileged channels
// (user management, backup/restore, factory reset, inventory zeroing,
// privileged settings writes). Broad reads and normal POS flow are NOT gated.

const { getActor } = require('./session');
const { getOpPolicy } = require('../ipc/operations');

// Return a denial object when the current actor may not run `channel`,
// otherwise null. Denials are plain objects so handlers can `return deny`.
function deniedFor(channel) {
  const policy = getOpPolicy(channel);
  if (!policy || !policy.roles) return null; // open op
  const actor = getActor();
  if (!actor) {
    return { success: false, code: 'NOT_AUTHENTICATED', error: 'Sign in required for this action' };
  }
  if (!policy.roles.includes(actor.role)) {
    return { success: false, code: 'FORBIDDEN', error: 'Insufficient permission for this action' };
  }
  return null;
}

// Convenience: is there an authenticated actor with one of `roles`?
function actorHasRole(...roles) {
  const actor = getActor();
  return !!actor && roles.includes(actor.role);
}

module.exports = { deniedFor, actorHasRole };
