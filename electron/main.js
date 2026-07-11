'use strict'

// Must be first — before any other require
process.env.ELECTRON_DISABLE_SANDBOX = '1'

const { app, dialog } = require('electron')

const fs = require('fs')
const path = require('path')
const os = require('os')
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
    'Samindra POS — Unexpected Error',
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
const { initDb, closeDb } = require('../database/db');
log('MAIN: db module required')
const { registerLicenseHandlers } = require('./ipc/license');
const { registerAuthHandlers } = require('./ipc/auth');
const { registerMenuHandlers } = require('./ipc/menu');
const { registerTablesHandlers } = require('./ipc/tables');
const { registerOrdersHandlers } = require('./ipc/orders');
const { registerBillingHandlers } = require('./ipc/billing');
const { registerInventoryHandlers } = require('./ipc/inventory');
const { registerPurchasesHandlers } = require('./ipc/purchases');
const { registerReportsHandlers } = require('./ipc/reports');
const { registerUsersHandlers } = require('./ipc/users');
const { registerSettingsHandlers } = require('./ipc/settings');
const { registerBackupHandlers } = require('./ipc/backup');
const { registerShiftHandlers } = require('./ipc/shifts');
const { registerExciseHandlers } = require('./ipc/excise');
const { registerHelpHandlers } = require('./ipc/help');

const isDev = !app.isPackaged;

let mainWindow;
let windowMinimizedAt = null;

app.on('second-instance', () => {
  if (!mainWindow) return
  if (mainWindow.isMinimized()) {
    mainWindow.restore()
  }
  mainWindow.focus()
})

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1200,
    minHeight: 700,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webGL: false,
      webSecurity: false,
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
    mainWindow.show();
    mainWindow.maximize();
  });

  // Open DevTools with Ctrl+Shift+I in production
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.control && input.shift && input.key.toLowerCase() === 'i') {
      mainWindow.webContents.openDevTools();
    }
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
          label: 'About Samindra',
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

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) return
  log('APP: app.whenReady called')
  console.log('APP: Starting initDb...')
  log('APP: Starting initDb...')
  // Initialize database
  try {
    await initDb()
    console.log('APP: initDb completed successfully')
    log('APP: initDb completed successfully')
  } catch (e) {
    console.error('APP: initDb failed:', e)
    log('APP: initDb failed: ' + e.message)
    dialog.showErrorBox(
      'Samindra POS — Database Error',
      `Failed to initialize database:\n\n${e.message}\n\nPlease check that the application has write permission to:\nC:\\Users\\[username]\\AppData\\Roaming\\samindra\\\n\nContact support if this issue persists.`
    )
    app.quit()
    return
  }

  // Register all IPC handlers
  registerLicenseHandlers();
  registerAuthHandlers();
  registerMenuHandlers();
  registerTablesHandlers();
  registerOrdersHandlers();
  registerBillingHandlers();
  registerInventoryHandlers();
  registerPurchasesHandlers();
  registerReportsHandlers();
  registerUsersHandlers();
  registerSettingsHandlers();
  registerBackupHandlers();
  registerShiftHandlers();
  registerExciseHandlers();
  registerHelpHandlers();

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
  closeDb();
});
