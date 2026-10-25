// electron/utils/events.js
// Broadcast a state-change ping to every renderer window so screens refresh
// immediately instead of waiting on their poll loop (e.g. the 15s tables
// poll was why settled tables looked "stuck green").
const { BrowserWindow } = require('electron');

// Extra sinks (e.g. the LAN server's SSE broadcast) receive the same
// (channel, payload) pings as local renderer windows.
const sinks = new Set();
function addSink(fn) {
  if (typeof fn === 'function') sinks.add(fn);
  return () => sinks.delete(fn);
}

function emitChanged(channel, payload) {
  try {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(channel, payload || {});
    }
  } catch (_) { /* renderer-less contexts (tests, scripts) */ }
  for (const sink of sinks) {
    try { sink(channel, payload || {}); } catch (_) {}
  }
}

module.exports = { emitChanged, addSink };
