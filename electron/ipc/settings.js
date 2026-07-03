// electron/ipc/settings.js
const { ipcMain, dialog, app } = require('electron');
const { getDb, saveDb, getDbPath } = require('../../database/db');
const fs = require('fs');
const path = require('path');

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

  ipcMain.handle('settings:exportDatabase', async () => {
    try {
      const dbPath = getDbPath();
      const result = await dialog.showSaveDialog({
        title: 'Export Database',
        defaultPath: path.join(app.getPath('downloads'), 'samindra-backup.db'),
        filters: [{ name: 'Database Files', extensions: ['db'] }]
      });

      if (result.canceled || !result.filePath) {
        return { success: false, canceled: true };
      }

      fs.copyFileSync(dbPath, result.filePath);
      return { success: true, path: result.filePath };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('settings:importDatabase', async () => {
    try {
      const result = await dialog.showOpenDialog({
        title: 'Import Database',
        filters: [{ name: 'Database Files', extensions: ['db'] }],
        properties: ['openFile']
      });

      if (result.canceled || result.filePaths.length === 0) {
        return { success: false, canceled: true };
      }

      const sourcePath = result.filePaths[0];
      const dbPath = getDbPath();

      // Validate the database file
      if (!fs.existsSync(sourcePath)) {
        return { success: false, error: 'File not found' };
      }

      // Copy the database file
      fs.copyFileSync(sourcePath, dbPath);

      // Reload the database
      const { reloadDb } = require('../../database/db');
      reloadDb();

      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });
}

module.exports = { registerSettingsHandlers };
