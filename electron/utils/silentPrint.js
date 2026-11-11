// electron/utils/silentPrint.js
// Hidden-window silent print — same mechanics as the receipt path in
// billing.js: print in flight → never destroy the WebContents until the
// native job settles (destroying mid-print crashes the process).

// Virtual printers (Print to PDF, XPS, OneNote, Fax) can NEVER print
// silently — the driver pops a Save-As dialog anyway. Detect them so every
// print path can route them through the OS print dialog instead.
function isVirtualPrinter(name) {
  return /pdf|xps|onenote|fax/i.test(String(name || ''))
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
          const silentMode = !!printerName && !isVirtualPrinter(printerName);
          printWin.webContents.print({
            // No configured or virtual printer → OS print dialog instead of
            // silently hitting the default (Print-to-PDF → Save-As dialog).
            silent: silentMode,
            printBackground: true,
            deviceName: printerName || undefined,
            copies: Math.max(1, Number(copies) || 1),
            pageSize: { width: paperSize === '58mm' ? 58000 : 80000, height: 297000 },
            margins: { marginType: 'custom', top: 0, bottom: 0, left: 0, right: 0 },
          }, (success, reason) => {
            printSettled = true;
            try { if (printWin && !printWin.isDestroyed()) printWin.close(); } catch (_) {}
            success ? resolve() : reject(new Error(reason || 'Print failed'));
          });
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Print timeout')), silentMode ? 15000 : 120000)),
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

// Reads the shared thermal_* settings the receipt printer uses — reports
// ride the same roll/printer/copies config, no new settings needed.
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
    paperSize: read('thermal_paper_size', '80mm') || '80mm',
    printerName: read('thermal_printer_name', '') || '',
    copies: Number(read('thermal_copies', '1')) || 1,
  };
}

module.exports = { silentPrintHtml, thermalPrintSettings, isVirtualPrinter };
