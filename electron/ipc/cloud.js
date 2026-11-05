// electron/ipc/cloud.js
// Renderer-facing surface for the POS Cloud Agent. Pairing and unpairing
// are owner-only — linking a business's data to a cloud account is the
// same trust class as changing UPI identity, so it gates on the owner
// role exactly like isOwnerWriteKey settings do.
const { ipcMain } = require('electron');
const { actorHasRole } = require('../utils/guard');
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
}

module.exports = { registerCloudHandlers };
