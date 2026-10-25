// electron/lan/handlerMap.js
// Registry of every IPC handler, captured by wrapping ipcMain.handle BEFORE
// the registerXxxHandlers() calls run. The LAN dispatcher invokes these same
// functions for remote clients — one code path, no duplicated logic.
const handlers = new Map();
let installed = false;

function install(ipcMain) {
  if (installed || !ipcMain || typeof ipcMain.handle !== 'function') return;
  const orig = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, fn) => {
    handlers.set(channel, fn);
    return orig(channel, fn);
  };
  installed = true;
}

function get(channel) { return handlers.get(channel); }
function has(channel) { return handlers.has(channel); }
function count() { return handlers.size; }
function put(channel, fn) { handlers.set(channel, fn); } // tests register here
function _clear() { handlers.clear(); } // tests

module.exports = { install, get, has, count, put, _clear };
