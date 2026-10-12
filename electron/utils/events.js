// electron/utils/events.js
// Broadcast a state-change ping to every renderer window so screens refresh
// immediately instead of waiting on their poll loop (e.g. the 15s tables
// poll was why settled tables looked "stuck green").
const { BrowserWindow } = require('electron');

function emitChanged(channel, payload) {
  try {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(channel, payload || {});
    }
  } catch (_) { /* renderer-less contexts (tests, scripts) */ }
}

module.exports = { emitChanged };
