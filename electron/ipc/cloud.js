// electron/ipc/cloud.js
// Renderer-facing surface for the POS Cloud Agent. Pairing and unpairing
// are owner-only — linking a business's data to a cloud account is the
// same trust class as changing UPI identity, so it gates on the owner
// role exactly like isOwnerWriteKey settings do.
const { ipcMain } = require('electron');
const { actorHasRole } = require('../utils/guard');
const { getActor } = require('../utils/session');
const agent = require('../cloud/agent');

const OWNER_REQUIRED = { success: false, code: 'FORBIDDEN', error: 'Owner sign-in required' };

function registerCloudHandlers() {
  ipcMain.handle('cloud:getStatus', () => agent.getStatus());

  ipcMain.handle('cloud:pair', async (_, code) => {
    if (!actorHasRole('owner')) return OWNER_REQUIRED;
    try { return await agent.pair(code); }
    catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('cloud:unpair', async () => {
    if (!actorHasRole('owner')) return OWNER_REQUIRED;
    try { return await agent.unpair(); }
    catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('cloud:setEnabled', async (_, on) => {
    if (!actorHasRole('owner')) return OWNER_REQUIRED;
    try { return await agent.enable(!!on); }
    catch (e) { return { success: false, error: e.message }; }
  });

  // Remote owner approval — the PIN-gate alternative. Any signed-in staff
  // may ASK (requesting is the whole point — staff don't hold the PIN);
  // the requester name rides along for the portal's audit trail. The
  // gated operation's own OM permission is still enforced at execution
  // time inside its handler.
  ipcMain.handle('cloud:requestApproval', async (_, { kind, payload } = {}) => {
    const actor = getActor();
    if (!actor) return { success: false, error: 'Sign in first' };
    try {
      return await agent.requestApproval({ kind, payload, requester: actor.name || String(actor.id || 'staff') });
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('cloud:listApprovals', () => agent.getApprovals(50));
}

// NOTE on actor resolution: getActor (not actorHasRole) is used for the
// requester name — owners may also request (e.g. a second terminal's
// staff-operated POS where the owner only watches the portal).

module.exports = { registerCloudHandlers };
