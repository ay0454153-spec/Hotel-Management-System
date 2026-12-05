'use strict'

// Must be first — before any other require
process.env.ELECTRON_DISABLE_SANDBOX = '1'

const { app, dialog } = require('electron')

const fs = require('fs')
const path = require('path')
const os = require('os')

let db = null
const logPath = path.join(os.homedir(), 'samindra-debug.log')
const log = (msg) => {
  const timestamp = new Date().toISOString()
  const logMsg = `[${timestamp}] ${msg}\n`
  try {
    fs.appendFileSync(logPath, logMsg)
  } catch (e) {
    // Ignore if log file can't be written yet
  }
  console.log(msg)
}

log('MAIN: main.js started loading')
log('MAIN: app required successfully')

process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error)
  dialog.showErrorBox(
    'HotelBarDost POS — Unexpected Error',
    `An unexpected error occurred:\n\n${error.message}\n\nPlease restart the application.\n\nIf this keeps happening contact support.`
  )
})

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled Rejection:', reason)
})

app.setName('samindra')

// Prevent concurrent Electron instances from writing to the same local DB file.
const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  log('APP: second instance blocked, quitting')
  app.quit()
  process.exit(0)
}

// Must be before whenReady and before any window
app.disableHardwareAcceleration()
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-gpu-sandbox')
app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-dev-shm-usage')
app.commandLine.appendSwitch('disable-setuid-sandbox')
app.commandLine.appendSwitch('disable-accelerated-2d-canvas')
app.commandLine.appendSwitch('disable-gl-drawing-for-tests')
app.commandLine.appendSwitch('in-process-gpu')

// Now load everything else
const { ipcMain, BrowserWindow, Menu } = require('electron')
log('MAIN: electron modules required')
const { getConfig } = require('./lan/config');
const handlerMap = require('./lan/handlerMap');
const { startLanServer, stopLanServer, registerLanHandlers } = require('./lan/server');
const { registerClientPrintHandlers } = require('./lan/clientPrint');
const { startBeacon, startListener, getActiveHosts } = require('./lan/beacon');
// Capture every ipcMain.handle registration into a map the LAN server
// dispatches on — MUST run before any registerXxxHandlers() call.
handlerMap.install(ipcMain);
const { initDb, closeDb, getDb, saveDb, getDbPath, discoverBackups, restoreFromBackup, resetDatabase } = require('../database/db');
log('MAIN: db module required')
const { registerDailyRegisterHandlers } = require('./ipc/dailyRegister');
const { registerAuditHandlers } = require('./ipc/audit');
const { registerLicenseHandlers } = require('./ipc/license');
const { registerAuthHandlers } = require('./ipc/auth');
const { registerMenuHandlers } = require('./ipc/menu');
const { registerExciseHandlers } = require('./ipc/excise');
const { registerTaxHandlers } = require('./ipc/tax');
const { registerImportHandlers } = require('./ipc/import');
const { registerRecipeHandlers } = require('./ipc/recipes');
const { registerCustomerHandlers } = require('./ipc/customers');
const { registerCustomerGroupHandlers } = require('./ipc/customerGroups');
const { registerHelpHandlers } = require('./ipc/help');
const { registerTablesHandlers } = require('./ipc/tables');
const { registerOrdersHandlers } = require('./ipc/orders');
const { registerBillingHandlers } = require('./ipc/billing');
const { registerKotHandlers } = require('./ipc/kot');
const { registerBarHandlers } = require('./ipc/bar');
const { registerInventoryHandlers } = require('./ipc/inventory');
const { registerPurchasesHandlers } = require('./ipc/purchases');
const { registerExpensesHandlers } = require('./ipc/expenses');
const { registerReportsHandlers } = require('./ipc/reports');
const { registerWaiterTasksHandlers } = require('./ipc/waiterTasks');
const { registerUsersHandlers } = require('./ipc/users');
const { registerSettingsHandlers } = require('./ipc/settings');
const { registerBackupHandlers } = require('./ipc/backup');
const { registerShiftHandlers } = require('./ipc/shifts');
const { registerDocsHandlers } = require('./ipc/docs');
const { registerMaintenanceHandlers } = require('./ipc/maintenance');
const { registerLedgerHandlers } = require('./ipc/ledger');
const { registerTransferHandlers } = require('./ipc/transfers');
const { registerCloudHandlers } = require('./ipc/cloud');
const { registerCycleHandlers, startCycleScheduler } = require('./ipc/cycle');
const { registerLodgingHandlers } = require('./ipc/lodging');
const { registerGuestHandlers } = require('./ipc/guest');
const cloudAgent = require('./cloud/agent');

const isDev = !app.isPackaged;

let mainWindow;
let windowMinimizedAt = null;

// LAN mode is decided from %userData%/mode.json (+ HBD_* env) once — the
// file may not exist until first run, but userData is stable by then.
let lanMode = 'host';
let lanHost = null;
let lanPort = 4077;
let lanQuitConfirmed = false; // user chose "Quit anyway" in the close guard
let isQuitting = false;

app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) {
    mainWindow.restore()
  }
  // The close-guard hides the window instead of quitting while devices are
  // connected — relaunching the app is how staff bring it back.
  mainWindow.show()
  mainWindow.focus()
})

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    // Below common low-res/scaled displays (1366×768@125% ≈ 1093 DIP):
    // the window must never be forced wider than the client's screen.
    minWidth: 960,
    minHeight: 640,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // Preload requires local modules (./lan/queue) and Node APIs — the
      // sandboxed preload whitelist would kill it with 'module not found'.
      sandbox: false,
      webGL: false,
      webSecurity: false,
      // The preload picks up LAN mode/host from argv — it can't read the
      // config file itself.
      additionalArguments: [
        `--hbd-mode=${lanMode}`,
        `--hbd-host=${lanHost || ''}`,
        `--hbd-port=${lanPort}`,
      ],
    },
    icon: isDev
      ? path.join(__dirname, '../public/icon.png')
      : path.join(process.resourcesPath, 'public/icon.png'),
    show: false,
    backgroundColor: '#FAFAFA',
  });

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(path.join(process.resourcesPath, 'dist/index.html'));
  }

  mainWindow.once('ready-to-show', () => {
    // Electron persists webContents zoom across launches — one accidental
    // Ctrl+= makes every screen render larger than the window forever.
    // Always boot at 100% so the layout always matches the real display.
    mainWindow.webContents.setZoomFactor(1);
    mainWindow.show();
    mainWindow.maximize();
  });

  // Open DevTools with Ctrl+Shift+I in production
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.control && input.shift && input.key.toLowerCase() === 'i') {
      mainWindow.webContents.openDevTools();
    }
  });

  // The LAN server lives and dies with this process — closing the window
  // while phones/tablets are connected strands every waiter mid-shift with
  // zero warning. Offer to keep the app alive in the background instead.
  mainWindow.on('close', (e) => {
    if (lanMode !== 'host' || lanQuitConfirmed || isQuitting) return;
    try {
      const lanDevices = require('./lan/devices');
      const cutoff = Date.now() - 15 * 60 * 1000;
      const recent = lanDevices.list().filter(d => {
        if (d.revoked) return false;
        const t = d.last_seen ? new Date(String(d.last_seen).replace(' ', 'T')).getTime() : 0;
        return t && t >= cutoff;
      });
      if (!recent.length) return;
      const r = dialog.showMessageBoxSync(mainWindow, {
        type: 'warning',
        title: 'Devices connected',
        message: `${recent.length} device${recent.length > 1 ? 's' : ''} connected to this PC's server recently`,
        detail: 'Waiter phones and tablets take orders through this PC — quitting disconnects them all immediately.\n\nKeep running hides this window and leaves the server up; relaunch the app anytime to reopen it.',
        buttons: ['Keep running', 'Quit anyway'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      if (r === 0) {
        e.preventDefault();
        mainWindow.hide();
        return;
      }
      lanQuitConfirmed = true;
    } catch (_) { /* device registry not ready — never block closing */ }
  });

  mainWindow.on('closed', () => {
    // Keep mainWindow reference for menu to work
    // mainWindow = null;
  });

  // Track window minimize/restore for PIN requirement
  mainWindow.on('minimize', () => {
    windowMinimizedAt = Date.now();
  });

  mainWindow.on('restore', () => {
    if (windowMinimizedAt) {
      const minimizedDuration = Date.now() - windowMinimizedAt;
      // Notify renderer if window was minimized for more than 5 minutes
      if (minimizedDuration > 5 * 60 * 1000) {
        mainWindow.webContents.send('window-resumed-after-minimize', { minimizedDuration });
      }
      windowMinimizedAt = null;
    }
  });

  mainWindow.on('focus', () => {
    if (windowMinimizedAt) {
      const minimizedDuration = Date.now() - windowMinimizedAt;
      if (minimizedDuration > 5 * 60 * 1000) {
        mainWindow.webContents.send('window-resumed-after-minimize', { minimizedDuration });
      }
      windowMinimizedAt = null;
    }
  });
}

function createMenu() {
  const template = [
    {
      label: 'File',
      submenu: [
        { role: 'quit', accelerator: 'Alt+F4' }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'copy', accelerator: 'CmdOrCtrl+C' },
        { role: 'paste', accelerator: 'CmdOrCtrl+V' }
      ]
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'maximize' }
      ]
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'About HotelBarDost',
          click: () => {
            mainWindow.webContents.send('show-about-dialog')
          }
        },
        { type: 'separator' },
        {
          label: 'User Guide',
          click: () => {
            mainWindow.webContents.send('show-user-guide')
          }
        },
        {
          label: 'Contact Support',
          click: () => {
            mainWindow.webContents.send('show-contact-support')
          }
        },
        { type: 'separator' },
        {
          label: 'Diagnostics',
          click: () => {
            mainWindow.webContents.send('show-diagnostics')
          }
        }
      ]
    }
  ];
  
  // In dev mode, keep View menu for debugging
  if (isDev) {
    template.splice(3, 0, {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    });
  }
  
  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

function registerAllHandlers() {
  registerLicenseHandlers();
  registerAuthHandlers();
  registerMenuHandlers();
  registerTablesHandlers();
  registerOrdersHandlers();
  registerBillingHandlers();
  registerKotHandlers();
  registerBarHandlers();
  registerInventoryHandlers();
  registerExpensesHandlers();
  registerPurchasesHandlers();
  registerReportsHandlers();
  registerWaiterTasksHandlers();
  registerUsersHandlers();
  registerSettingsHandlers();
  registerBackupHandlers();
  registerShiftHandlers();
  registerExciseHandlers();
  registerDocsHandlers();
  registerTaxHandlers();
  registerImportHandlers();
  registerRecipeHandlers();
  registerCustomerHandlers();
  registerCustomerGroupHandlers();
  registerHelpHandlers();
  registerMaintenanceHandlers();
  registerLedgerHandlers();
  registerLodgingHandlers();
  registerTransferHandlers();
  registerDailyRegisterHandlers();
  registerAuditHandlers();
  registerGuestHandlers(ipcMain);
  registerLanHandlers(ipcMain);
  // Client-local printing — harmless on the host (UI only surfaces it in
  // client mode), required on clients for the printJob relay in preload.
  registerClientPrintHandlers(ipcMain);
}

function registerOpenExternal() {
  // Open external URLs (e.g. WhatsApp eBill links) in the system browser.
  // Runs client-locally on LAN clients — never routed through the host.
  const { shell } = require('electron');
  ipcMain.handle('app:openExternal', (_, url) => {
    try {
      if (typeof url !== 'string') {
        return { success: false, error: 'Invalid URL' };
      }
      // Allow only explicitly supported schemes: http(s) links and the sms:
      // composer URI used by the manual Khata share/reminder handoff.
      // Everything else (javascript:, file:, data:, custom schemes) is rejected.
      const isHttp = /^https?:\/\//i.test(url);
      const isSms = /^sms:\+?[0-9]+/i.test(url);
      if (!isHttp && !isSms) {
        return { success: false, error: 'Invalid URL' };
      }
      shell.openExternal(url);
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });
}

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) return
  log('APP: app.whenReady called')

  // Resolve LAN mode before initDb — a CLIENT pc owns no database.
  try {
    const cfg = getConfig(app);
    lanMode = cfg.mode;
    lanHost = cfg.host;
    lanPort = cfg.port;
  } catch (e) { log('APP: lan config read failed: ' + e.message); }
  log(`APP: lan mode=${lanMode} host=${lanHost} port=${lanPort}`)

  if (lanMode === 'client') {
    // Listen for host beacons — lets lan:discoverPeers spot a second host.
    startListener();
    log('APP: CLIENT mode — skipping initDb, all data via host ' + lanHost);
    registerAllHandlers();
    registerOpenExternal();
    createWindow();
    createMenu();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
    return;
  }

  console.log('APP: Starting initDb...')
  log('APP: Starting initDb...')
  // Initialize database
  try {
    const result = await initDb()
    db = result.db
    
    // Show notification if database was auto-restored from backup
    if (result.autoRestored) {
      const { dialog } = require('electron')
      dialog.showMessageBox({
        type: 'warning',
        title: 'HotelBarDost POS — Database Restored',
        message: 'Database Automatically Restored',
        detail: 'Your database was corrupted and has been automatically restored from a backup. Your data should be intact. If you notice any issues, please contact support.',
        buttons: ['OK']
      })
    }
    
    console.log('APP: initDb completed successfully')
    log('APP: initDb completed successfully')
  } catch (e) {
    console.error('APP: initDb failed:', e)
    log('APP: initDb failed: ' + e.message)

    const dbPath = getDbPath()
    const backups = discoverBackups(dbPath)

    // Check if this is a migration error
    const isMigrationError = e.message.includes('Migration') && e.message.includes('failed')

    let message = ''
    if (isMigrationError) {
      // Parse migration error details
      const migrationMatch = e.message.match(/Migration (\d+) \((.+?)\) failed: (.+)/)
      if (migrationMatch) {
        const migrationVersion = migrationMatch[1]
        const migrationDescription = migrationMatch[2]
        const migrationError = migrationMatch[3]

        message = `Database Migration Failed\n\n`
        message += `Migration Version: ${migrationVersion}\n`
        message += `Migration Description: ${migrationDescription}\n`
        message += `Error: ${migrationError}\n\n`
        message += `The application attempted to roll back to the pre-upgrade backup.\n`
        message += `If the rollback was successful, your data should be intact.\n\n`
        message += `Pre-upgrade backups are located in:\n`
        message += `- Documents/SamindraBackups/\n`
        message += `- AppData/samindra/backups/auto/\n\n`
        message += `If the issue persists, please contact support with the error details above.`
      } else {
        message = `Database Migration Failed:\n\n${e.message}\n\nPlease contact support with this error.`
      }
    } else {
      // Generic database error
      message = `Failed to initialize database:\n\n${e.message}\n\nDatabase path: ${dbPath}\n\n`
      if (backups.length > 0) {
        message += `Found ${backups.length} backup(s):\n\n`
        backups.slice(0, 3).forEach((b, i) => {
          const sizeMB = (b.size / (1024 * 1024)).toFixed(2)
          message += `${i + 1}. ${b.name}\n`
          message += `   Source: ${b.source}\n`
          message += `   Date: ${b.modified}\n`
          message += `   Size: ${sizeMB} MB\n\n`
        })
        if (backups.length > 3) {
          message += `... and ${backups.length - 3} more backups\n\n`
        }
      } else {
        message += `No backups found.\n\n`
      }
      message += `Choose an option below to recover your data.`
    }

    const response = dialog.showMessageBoxSync({
      type: 'error',
      title: isMigrationError ? 'HotelBarDost POS — Migration Failed' : 'HotelBarDost POS — Database Error',
      message: isMigrationError ? 'Database Migration Failed' : 'Database Initialization Failed',
      detail: message,
      buttons: isMigrationError ? ['Quit'] : (backups.length > 0 ? ['Quit', 'Restore Latest Backup', 'Choose Backup'] : ['Quit', 'Start Fresh']),
      defaultId: 0,
      cancelId: 0
    })

    if (response === 1 && backups.length > 0) {
      // Restore latest backup - show confirmation dialog first
      const backup = backups[0]
      const sizeMB = (backup.size / (1024 * 1024)).toFixed(2)
      const confirmMessage = `You are about to restore your database from a backup.\n\nBackup Details:\n`
        + `Name: ${backup.name}\n`
        + `Source: ${backup.source}\n`
        + `Date: ${backup.modified}\n`
        + `Size: ${sizeMB} MB\n\n`
        + `⚠️ WARNING: This will replace your current database.\n`
        + `Your current database will be saved as a backup before restoring.\n\n`
        + `Do you want to continue?`

      const confirmResponse = dialog.showMessageBoxSync({
        type: 'warning',
        title: 'Confirm Backup Restore',
        message: 'Restore Backup',
        detail: confirmMessage,
        buttons: ['Cancel', 'Restore'],
        defaultId: 0,
        cancelId: 0
      })

      if (confirmResponse === 1) {
        try {
          const result = restoreFromBackup(backup.path, dbPath)
          dialog.showMessageBoxSync({
            type: 'info',
            title: 'Backup Restored',
            message: 'Backup restored successfully',
            detail: `Restored from: ${backup.name}\n\nPrevious database saved to: ${result.beforeRestorePath}\n\nPlease restart the application.`
          })
          app.quit()
          return
        } catch (restoreError) {
          dialog.showErrorBox(
            'Restore Failed',
            `Failed to restore backup:\n\n${restoreError.message}`
          )
          app.quit()
          return
        }
      } else {
        app.quit()
        return
      }
    } else if (response === 2 && backups.length > 0) {
      // Show file picker to choose backup
      const result = dialog.showOpenDialogSync({
        title: 'Select Backup to Restore',
        filters: [{ name: 'SQLite Database', extensions: ['db'] }],
        properties: ['openFile']
      })
      if (result && result[0]) {
        const selectedBackupPath = result[0]
        const selectedBackupName = path.basename(selectedBackupPath)

        // Get backup metadata
        let backupSize = 0
        let backupDate = 'Unknown'
        try {
          const stats = fs.statSync(selectedBackupPath)
          backupSize = stats.size
          backupDate = stats.mtime.toLocaleString()
        } catch (e) {
          console.error('Failed to get backup stats:', e.message)
        }

        const sizeMB = (backupSize / (1024 * 1024)).toFixed(2)
        const confirmMessage = `You are about to restore your database from a backup.\n\nBackup Details:\n`
          + `Name: ${selectedBackupName}\n`
          + `Date: ${backupDate}\n`
          + `Size: ${sizeMB} MB\n\n`
          + `⚠️ WARNING: This will replace your current database.\n`
          + `Your current database will be saved as a backup before restoring.\n\n`
          + `Do you want to continue?`

        const confirmResponse = dialog.showMessageBoxSync({
          type: 'warning',
          title: 'Confirm Backup Restore',
          message: 'Restore Backup',
          detail: confirmMessage,
          buttons: ['Cancel', 'Restore'],
          defaultId: 0,
          cancelId: 0
        })

        if (confirmResponse === 1) {
          try {
            const restoreResult = restoreFromBackup(selectedBackupPath, dbPath)
            dialog.showMessageBoxSync({
              type: 'info',
              title: 'Backup Restored',
              message: 'Backup restored successfully',
              detail: `Previous database saved to: ${restoreResult.beforeRestorePath}\n\nPlease restart the application.`
            })
            app.quit()
            return
          } catch (restoreError) {
            dialog.showErrorBox(
              'Restore Failed',
              `Failed to restore backup:\n\n${restoreError.message}`
            )
            app.quit()
            return
          }
        } else {
          app.quit()
          return
        }
      } else {
        app.quit()
        return
      }
    } else if (response === 1 && backups.length === 0) {
      // Start fresh
      try {
        const resetResult = resetDatabase(dbPath)
        dialog.showMessageBoxSync({
          type: 'info',
          title: 'Database Reset',
          message: 'Database reset successfully',
          detail: resetResult.resetPath ? `Previous database saved to: ${resetResult.resetPath}\n\nPlease restart the application.` : 'Please restart the application.'
        })
        app.quit()
        return
      } catch (resetError) {
        dialog.showErrorBox(
          'Reset Failed',
          `Failed to reset database:\n\n${resetError.message}`
        )
        app.quit()
        return
      }
    } else {
      app.quit()
      return
    }
  }

  registerAllHandlers();
  registerCloudHandlers();
  registerCycleHandlers();
  registerOpenExternal();

  // Data cycle due-check — host only, hourly. Flags a due cycle to the UI;
  // the reset itself still requires the owner PIN (never silent).
  startCycleScheduler();

  // Cloud agent — outbound-only channel to the portal backend. Additive:
  // never in the billing path; idles when disabled/unpaired. Fire-and-
  // forget so boot is never blocked by network state.
  cloudAgent.start().catch((e) => log('APP: cloud agent start failed: ' + e.message));

  // HOST also serves LAN clients — every registered channel above is
  // reachable via /api/invoke subject to lan/policy.js.
  startLanServer({ port: lanPort, appName: 'HotelBarDost' }).then((r) => {
    if (r.error) { log('APP: LAN server failed: ' + r.error); return; }
    log('APP: LAN server on :' + r.port);
    const os = require('os');
    startBeacon({ id: `${os.hostname()}`, port: r.port });
    // A host also listens — a second host on the LAN is a data-splitting
    // hazard worth screaming about in the log.
    startListener({ onSeen: () => {} });
    const dualCheck = setInterval(() => {
      const others = getActiveHosts().filter((h) => h.id !== os.hostname());
      if (others.length) log('APP: WARNING second LAN host detected: ' + JSON.stringify(others));
    }, 10000);
    if (dualCheck.unref) dualCheck.unref();
  }).catch((e) => log('APP: LAN server error: ' + e.message));

  createWindow();
  createMenu();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  closeDb();
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  isQuitting = true;
  closeDb();
});
