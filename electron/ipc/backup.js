// electron/ipc/backup.js
const { ipcMain, dialog, app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const { getDbFilePath, reloadDb } = require('../../database/db');

function registerBackupHandlers() {
  ipcMain.handle('backup:getInfo', () => {
    const dbPath = getDbFilePath();
    try {
      const stats = fs.statSync(dbPath);
      return {
        path: dbPath,
        size: stats.size,
        lastModified: stats.mtime.toISOString(),
        exists: true,
      };
    } catch {
      return { path: dbPath, exists: false };
    }
  });

  ipcMain.handle('backup:create', async () => {
    const dbPath = getDbFilePath();
    const backupDir = path.join(app.getPath('userData'), 'backups');
    if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });

    const now = new Date();
    const timestamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const backupPath = path.join(backupDir, `samindra-backup-${timestamp}.db`);

    try {
      fs.copyFileSync(dbPath, backupPath);
      return { success: true, path: backupPath };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('backup:exportToFolder', async (event) => {
    const win = require('electron').BrowserWindow.fromWebContents(event.sender);
    const result = await dialog.showSaveDialog(win, {
      title: 'Export Database Backup',
      defaultPath: `samindra-backup-${Date.now()}.db`,
      filters: [{ name: 'SQLite Database', extensions: ['db'] }],
    });
    if (result.canceled) return { success: false, canceled: true };

    const dbPath = getDbFilePath();
    try {
      fs.copyFileSync(dbPath, result.filePath);
      return { success: true, path: result.filePath };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('backup:restore', async (event) => {
    const win = require('electron').BrowserWindow.fromWebContents(event.sender);
    const result = await dialog.showOpenDialog(win, {
      title: 'Select Backup File to Restore',
      filters: [{ name: 'SQLite Database', extensions: ['db'] }],
      properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths[0]) return { success: false, canceled: true };

    const dbPath = getDbFilePath();
    const srcPath = result.filePaths[0];

    try {
      // Backup current before restoring
      const safePath = dbPath + '.before-restore-' + Date.now();
      fs.copyFileSync(dbPath, safePath);
      fs.copyFileSync(srcPath, dbPath);

      // Reload database in memory
      reloadDb();

      // Notify renderer to refresh
      const mainWindow = BrowserWindow.getAllWindows()[0];
      if (mainWindow) {
        mainWindow.webContents.send('database-restored');
      }

      return { success: true, message: 'Restore complete. Please restart the application.' };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('backup:list', () => {
    const backupDir = path.join(app.getPath('userData'), 'backups');
    if (!fs.existsSync(backupDir)) return [];
    try {
      const files = fs.readdirSync(backupDir)
        .filter(f => f.endsWith('.db'))
        .map(f => {
          const fp = path.join(backupDir, f);
          const stats = fs.statSync(fp);
          return { name: f, path: fp, size: stats.size, created: stats.mtime.toISOString() };
        })
        .sort((a, b) => new Date(b.created) - new Date(a.created));
      return files;
    } catch {
      return [];
    }
  });

  ipcMain.handle('backup:deleteBackup', (_, filePath) => {
    try {
      fs.unlinkSync(filePath);
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });
}

module.exports = { registerBackupHandlers };
