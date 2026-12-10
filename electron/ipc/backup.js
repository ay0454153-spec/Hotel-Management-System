// electron/ipc/backup.js
const { ipcMain, dialog, app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const { getDbFilePath, getDb, getActiveClientKey, reloadDb, isValidSQLiteDatabase, rotateBackups, createBackupMetadata, flushDbNow } = require('../../database/db');
const { deniedFor } = require('../utils/guard');

// Read identity markers from an arbitrary .db file (restore-time check).
// client_key is our explicit binding; restaurant_name is the legacy fallback.
async function readDbMeta(filePath) {
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  try {
    const db = new SQL.Database(fs.readFileSync(filePath));
    const get = (key) => {
      try {
        const r = db.exec('SELECT value FROM settings WHERE key=?', [key]);
        return r.length && r[0].values.length ? String(r[0].values[0][0] || '') : null;
      } catch (_) { return null; }
    };
    const meta = { client_key: get('client_key'), restaurant_name: get('restaurant_name') };
    db.close();
    return meta;
  } catch (_) { return null; }
}

function registerBackupHandlers() {
  ipcMain.handle('backup:getInfo', () => {
    const deny = deniedFor('backup:getInfo');
    if (deny) return deny;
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
    const deny = deniedFor('backup:create');
    if (deny) return deny;
    const dbPath = getDbFilePath();

    // Local backup directory (survives reinstall, does not survive Windows reset)
    const backupDir = path.join(app.getPath('userData'), 'backups');
    if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });

    // Documents backup directory (survives uninstall and most user actions)
    const docsBackupDir = path.join(app.getPath('documents'), 'SamindraBackups');
    if (!fs.existsSync(docsBackupDir)) fs.mkdirSync(docsBackupDir, { recursive: true });

    const now = new Date();
    const timestamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const appVersion = app.getVersion();
    const fileName = `hotel-krishiraj-manual-v${appVersion}-${timestamp}.db`;
    const localBackupPath = path.join(backupDir, fileName);
    const docsBackupPath = path.join(docsBackupDir, fileName);

    try {
      // Flush deferred writes first — the copies below read the DB FILE,
      // not the in-memory image.
      flushDbNow()
      // Atomic backup write with validation for local location
      const localTempPath = localBackupPath + '.tmp'
      fs.copyFileSync(dbPath, localTempPath)
      if (isValidSQLiteDatabase(localTempPath)) {
        fs.renameSync(localTempPath, localBackupPath)
        createBackupMetadata(localBackupPath, 'manual', null)
      } else {
        fs.unlinkSync(localTempPath)
        return { success: false, error: 'Local backup validation failed' }
      }

      // Atomic backup write with validation for Documents location
      const docsTempPath = docsBackupPath + '.tmp'
      fs.copyFileSync(dbPath, docsTempPath)
      if (isValidSQLiteDatabase(docsTempPath)) {
        fs.renameSync(docsTempPath, docsBackupPath)
        createBackupMetadata(docsBackupPath, 'manual', null)
      } else {
        fs.unlinkSync(docsTempPath)
        // Clean up local backup if docs backup failed
        if (fs.existsSync(localBackupPath)) {
          try { fs.unlinkSync(localBackupPath) } catch (cleanupError) { console.error('Failed to cleanup local backup:', cleanupError.message) }
        }
        return { success: false, error: 'Documents backup validation failed' }
      }

      // Prevent unbounded backup growth
      rotateBackups(backupDir, 15, 'hotel-krishiraj-')
      rotateBackups(docsBackupDir, 20, 'hotel-krishiraj-')

      // Cloud outbox: same durable queue shift-close snapshots use. Enqueue
      // after the validated rename; failures never undo a valid backup.
      try {
        const outbox = require('../cloud/outbox');
        outbox.enqueueBackup({
          kind: 'manual',
          businessDate: new Date().toISOString().slice(0, 10),
          filePath: localBackupPath,
        });
        try { require('../cloud/uploader').kick(); } catch (_) {}
      } catch (e) {
        console.warn('Cloud outbox enqueue failed:', e.message);
      }

      return { success: true, paths: [localBackupPath, docsBackupPath] };
    } catch (e) {
      // Clean up temp files if they exist
      const localTempPath = localBackupPath + '.tmp'
      const docsTempPath = docsBackupPath + '.tmp'
      if (fs.existsSync(localTempPath)) {
        try { fs.unlinkSync(localTempPath) } catch (cleanupError) { console.error('Failed to cleanup temp file:', cleanupError.message) }
      }
      if (fs.existsSync(docsTempPath)) {
        try { fs.unlinkSync(docsTempPath) } catch (cleanupError) { console.error('Failed to cleanup temp file:', cleanupError.message) }
      }
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('backup:exportToFolder', async (event) => {
    const deny = deniedFor('backup:exportToFolder');
    if (deny) return deny;
    const win = require('electron').BrowserWindow.fromWebContents(event.sender);
    const result = await dialog.showSaveDialog(win, {
      title: 'Export Database Backup',
      defaultPath: `hotelbardost-backup-${Date.now()}.db`,
      filters: [{ name: 'SQLite Database', extensions: ['db'] }],
    });
    if (result.canceled) return { success: false, canceled: true };

    const dbPath = getDbFilePath();
    try {
      flushDbNow()
      fs.copyFileSync(dbPath, result.filePath);
      return { success: true, path: result.filePath };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('backup:restore', async (event) => {
    const deny = deniedFor('backup:restore');
    if (deny) return deny;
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
      // Validate backup before restore
      if (!isValidSQLiteDatabase(srcPath)) {
        return { success: false, error: 'Backup file is corrupted or invalid' };
      }

      // Client-binding check — restoring another client's DB swaps identity,
      // activation and bill continuity silently. Stamp this DB's key so future
      // restores can compare, then check the incoming file.
      const activeKey = (() => { try { return getActiveClientKey(); } catch (_) { return null; } })();
      let bindingWarning = null;
      try {
        const live = getDb();
        if (live && activeKey) {
          live.run("INSERT OR IGNORE INTO settings (key, value) VALUES ('client_key', ?)", [activeKey]);
        }
      } catch (_) { /* non-fatal */ }
      try {
        const src = await readDbMeta(srcPath);
        if (src) {
          if (src.client_key && activeKey && src.client_key !== activeKey) {
            bindingWarning = `This backup belongs to a DIFFERENT client ("${src.client_key}") — its identity, activation and bill history will replace yours.`;
          } else if (!src.client_key && src.restaurant_name) {
            // Legacy DBs have no client_key — fall back to business-name compare.
            const cur = (() => {
              try {
                const r = getDb().exec("SELECT value FROM settings WHERE key='restaurant_name'");
                return r.length && r[0].values.length ? String(r[0].values[0][0] || '') : null;
              } catch (_) { return null; }
            })();
            if (cur && src.restaurant_name !== cur) {
              bindingWarning = `This backup is for "${src.restaurant_name}" — different from this installation ("${cur}"). Verify you picked the right file.`;
            }
          }
        }
      } catch (_) { /* binding check is best-effort — never block a valid restore */ }

      // Get backup metadata for confirmation
      const backupStats = fs.statSync(srcPath);
      const backupSize = (backupStats.size / 1024 / 1024).toFixed(2); // MB
      const backupDate = backupStats.mtime.toLocaleString();

      // Show confirmation dialog
      const confirmResult = await dialog.showMessageBox(win, {
        type: 'warning',
        title: 'Confirm Restore',
        message: 'Restore Database Backup',
        detail: `Backup Date: ${backupDate}\nBackup Size: ${backupSize} MB${bindingWarning ? '\n\n⚠ ' + bindingWarning : ''}\n\nThis will replace ALL current data with the selected backup.\n\nAre you sure you want to continue?`,
        buttons: ['Cancel', 'Restore'],
        defaultId: 0,
        cancelId: 0
      });

      if (confirmResult.response !== 1) {
        return { success: false, canceled: true };
      }

      // Backup current before restoring — flush so the snapshot holds
      // pending writes AND reloadDb discards nothing unflushed.
      flushDbNow()
      const safePath = dbPath + '.before-restore-' + Date.now();
      fs.copyFileSync(dbPath, safePath);
      fs.copyFileSync(srcPath, dbPath);

      // Reload database in memory
      // Reload WITHOUT flushing: the file on disk is the restored backup;
      // flushing the old in-memory DB would clobber it again.
      reloadDb({ flush: false });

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
    const deny = deniedFor('backup:deleteBackup');
    if (deny) return deny;
    try {
      // Deletes are confined to the app's own backup directory — a caller
      // may never unlink an arbitrary path.
      const backupDir = path.resolve(app.getPath('userData'), 'backups');
      const target = path.resolve(String(filePath || ''));
      if (!target.startsWith(backupDir + path.sep)) {
        return { success: false, error: 'Invalid backup path' };
      }
      fs.unlinkSync(target);
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });
}

module.exports = { registerBackupHandlers };
