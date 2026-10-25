// electron/utils/session.js
// Minimal main-process actor record. The renderer already establishes a user
// session on login (authStore + localStorage); this module mirrors the
// authenticated identity in the main process so capability-gated IPC
// operations have a trusted-ish actor to check instead of trusting args.
//
// This is NOT a real session/token system — on a single PC it is the same
// trust boundary as the renderer itself. Its purpose in Phase 0 is to give
// authorization checks a consistent actor (and to become the hook for a real
// token session when LAN transport is built).

let actor = null;

function setActor(user) {
  if (!user || user.id == null) return;
  actor = { id: user.id, name: user.name || null, role: user.role || null };
}

function getActor() {
  return actor;
}

function clearActor() {
  actor = null;
}

module.exports = { setActor, getActor, clearActor };
