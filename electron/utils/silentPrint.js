// electron/utils/silentPrint.js
// Hidden-window silent print — same mechanics as the receipt path in
// billing.js: print in flight → never destroy the WebContents until the
// native job settles (destroying mid-print crashes the process).

// Virtual printers (Print to PDF, XPS, OneNote, Fax) can NEVER print
// silently — the driver pops a Save-As dialog anyway. Remote-support drivers
// (AnyDesk, TeamViewer …) are worse: a silent job to them can fault the
// Chromium print pipeline and take the whole process down. Detect them so
// every print path can route or skip them instead.
function isVirtualPrinter(name) {
  return /pdf|xps|onenote|fax|anydesk|teamviewer/i.test(String(name || ''))
}

// Resolve where a print would actually land: the configured name, else the
// Windows default printer. Returns { deviceName, virtual } so callers can
// print silently to physical targets (incl. an unconfigured real default)
// and only surface the OS dialog when the target is a virtual driver.
async function resolvePrintTarget(webContents, printerName) {
  if (printerName) {
    return { deviceName: printerName, virtual: isVirtualPrinter(printerName) };
  }
  try {
    const printers = await webContents.getPrintersAsync();
    const def = printers.find(p => p.isDefault) || printers[0];
    return { deviceName: def ? def.name : '', virtual: def ? isVirtualPrinter(def.name) : false };
  } catch (_) {
    return { deviceName: '', virtual: false };
  }
}

function silentPrintHtml(html, { paperSize = '80mm', printerName = '', copies = 1 } = {}) {
  const { BrowserWindow } = require('electron');
  let printWin = null;
  let printIssued = false;
  let printSettled = false;

  return (async () => {
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    try {
      printWin = new BrowserWindow({
        width: 400,
        height: 800,
        show: false,
        webPreferences: { nodeIntegration: false, contextIsolation: true },
      });
      await printWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);

      await Promise.race([
        new Promise((resolve, reject) => {
          printIssued = true;
          return resolvePrintTarget(printWin.webContents, printerName).then(target => {
          const silentMode = !target.virtual;
          printWin.webContents.print({
            // Silent to any physical target (configured or Windows default);
            // OS dialog only when the target is virtual → Save-As mid-service.
            silent: silentMode,
            printBackground: true,
            deviceName: target.deviceName || undefined,
            copies: Math.max(1, Number(copies) || 1),
            pageSize: { width: paperSize === '58mm' ? 58000 : 80000, height: 297000 },
            margins: { marginType: 'custom', top: 0, bottom: 0, left: 0, right: 0 },
          }, (success, reason) => {
            printSettled = true;
            try { if (printWin && !printWin.isDestroyed()) printWin.close(); } catch (_) {}
            success ? resolve() : reject(new Error(reason || 'Print failed'));
          });
          }).catch(reject);
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Print timeout')), 120000)),
      ]);

      printWin = null;
      if (win && !win.isDestroyed()) win.focus();
      return { success: true };
    } catch (err) {
      if (printWin && !printWin.isDestroyed()) {
        const w = printWin;
        if (printSettled || !printIssued) {
          try { w.close(); } catch (_) {}
        } else {
          const sweep = setTimeout(() => { try { if (!w.isDestroyed()) w.destroy(); } catch (_) {} }, 120000);
          if (sweep.unref) sweep.unref();
        }
      }
      const w2 = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
      if (w2 && !w2.isDestroyed()) w2.focus();
      return { success: false, error: err.message };
    }
  })();
}

// Thermal print resolution for reports: dedicated report_* keys first, the
// receipt thermal_* config as the fallback — stores can point reports at a
// different roll printer without touching the bill path.
function thermalPrintSettings(db) {
  const read = (key, fallback) => {
    try {
      const st = db.prepare('SELECT value FROM settings WHERE key=?');
      st.bind([key]);
      st.step();
      const v = st.getAsObject()?.value;
      st.free();
      return v ?? fallback;
    } catch (_) { return fallback; }
  };
  return {
    paperSize: read('report_paper_size', '') || read('thermal_paper_size', '80mm') || '80mm',
    printerName: read('report_printer_name', '') || read('thermal_printer_name', '') || '',
    copies: Number(read('report_copies', '') || read('thermal_copies', '1')) || 1,
  };
}

module.exports = { silentPrintHtml, thermalPrintSettings, isVirtualPrinter, resolvePrintTarget };
