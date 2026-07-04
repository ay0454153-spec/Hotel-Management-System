// electron/ipc/settings.js
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');

function registerSettingsHandlers() {
  ipcMain.handle('settings:getAll', () => {
    const db = getDb();
    const stmt = db.prepare('SELECT key, value FROM settings');
    const rows = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    stmt.free();
    return Object.fromEntries(rows.map(r => [r.key, r.value]));
  });

  ipcMain.handle('settings:get', (_, key) => {
    const db = getDb();
    const stmt = db.prepare('SELECT value FROM settings WHERE key=?');
    stmt.bind([key]);
    const row = stmt.getAsObject();
    stmt.free();
    return row?.value ?? null;
  });

  ipcMain.handle('settings:set', (_, key, value) => {
    const db = getDb();
    try {
      const stmt = db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now','localtime'))");
      stmt.run([key, String(value)]);
      stmt.free();
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('settings:setMany', (_, pairs) => {
    const db = getDb();
    try {
      const stmt = db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now','localtime'))");
      for (const [key, value] of Object.entries(pairs)) {
        stmt.run([key, String(value ?? '')]);
      }
      stmt.free();
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });
}

module.exports = { registerSettingsHandlers };
