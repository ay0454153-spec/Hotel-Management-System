// electron/lan/clientPrint.js
// Client-local printing for LAN client PCs. A client owns no database and
// routes every data call to the host — but a bill receipt is a LOCAL action:
// the host returns rendered HTML inside the invoke reply (`printJob`), the
// preload hands it to client:printHtml, and this prints it on THIS PC's
// printer (the till that generated the bill gets the slip, not the host).
//
// The printer is chosen per-machine in Settings → "This PC's printer" and
// persisted in %APPDATA%/hotelbardost/client-print.json — deliberately
// separate from mode.json (lan:setMode rewrites that file) and independent
// of the host's thermal_printer_name (that resolves host-side devices).
const fs = require('fs');
const path = require('path');

const CFG_FILE = 'client-print.json';

function cfgPath(app) {
  return path.join(app.getPath('userData'), CFG_FILE);
}

function readCfg(app) {
  try {
    return JSON.parse(fs.readFileSync(cfgPath(app), 'utf8')) || {};
  } catch (_) {
    return {};
  }
}

function writeCfg(app, patch) {
  const next = { ...readCfg(app), ...patch };
  fs.writeFileSync(cfgPath(app), JSON.stringify(next));
  return next;
}

function registerClientPrintHandlers(ipcMain) {
  const { app, BrowserWindow } = require('electron');
  const { silentPrintHtml } = require('../utils/silentPrint');

  // This PC's OS printer list — feeds the Settings dropdown on clients.
  // Same semantics as billing:getPrinters but resolved LOCALLY.
  ipcMain.handle('client:getPrinters', async (event) => {
    try {
      const wc = event.sender
        || (BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0])?.webContents;
      const printers = wc ? await wc.getPrintersAsync() : [];
      return printers.map(p => ({ name: p.name, isDefault: p.isDefault, status: p.status }));
    } catch (_) {
      return [];
    }
  });

  ipcMain.handle('client:getPrinter', () => ({
    success: true,
    printer: readCfg(app).printer || '',
  }));

  ipcMain.handle('client:setPrinter', (_, name) => {
    try {
      writeCfg(app, { printer: String(name || '').trim() });
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // Save host-returned export bytes (PDF/xlsx/csv) on THIS PC — the local
  // counterpart of client:printHtml for fileOut replies from remote output
  // channels. File picker lands on the machine that asked, never the host.
  ipcMain.handle('client:saveFile', async (event, file) => {
    try {
      const { dialog } = require('electron');
      const wc = event.sender
        || (BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0])?.webContents;
      const win = wc ? BrowserWindow.fromWebContents(wc) : null;
      const opts = {
        title: 'Save file',
        defaultPath: file.fileName || 'export',
      };
      const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
      if (res.canceled || !res.filePath) return { success: false, canceled: true };
      fs.writeFileSync(res.filePath, Buffer.from(String(file.b64 || ''), 'base64'));
      return { success: true, path: res.filePath };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // Print host-rendered HTML on this PC. printerName inside the job wins
  // (explicit override), else this PC's configured printer, else OS default.
  ipcMain.handle('client:printHtml', async (_, job) => {
    const j = job || {};
    if (!j.html) return { success: false, error: 'Nothing to print' };
    const cfg = readCfg(app);
    return silentPrintHtml(String(j.html), {
      paperSize: j.paperSize || '80mm',
      printerName: j.printerName != null ? String(j.printerName) : (cfg.printer || ''),
      copies: j.copies || 1,
    });
  });
}

module.exports = { registerClientPrintHandlers };
