// electron/ipc/excise.js
// Thin IPC layer over services/excise/ExciseReportService.js.
// All report math lives in the (electron-free, unit-testable) service.
const { ipcMain, BrowserWindow } = require('electron');
const { getDb } = require('../../database/db');
const svc = require('../../services/excise/ExciseReportService');
const { savePdfWithDialog, saveBufferWithDialog, previewHtml, htmlToPdfBuffer } = require('../utils/docExport');

// Remote callers (client PCs, /app/ tablets) pass __hbdOutput and receive
// rendered HTML (printable) or file bytes (fileOut) — the host can't pop
// previews or dialogs for them.
const REMOTE_NEEDS_MODE = () => ({ success: false, error: 'Remote clients must pass an output mode' });
const fileOut = (buf, fileName, mime) => ({ success: true, fileOut: { b64: Buffer.from(buf).toString('base64'), fileName, mime } });
const { hasColumn } = require('../utils/ledger');
const { deniedFor } = require('../utils/guard');
const XLSX = require('xlsx');

// Report registry — one entry per excise document. PDF export and Print both
// render through the SAME builder, so printed output is identical to the PDF.
const EXCISE_DOCS = {
  daily: {
    data: (db, p) => svc.getDailyRegisterData(db, p.date),
    html: (meta, d) => svc.buildDailyPdfHtml(meta, d),
    file: (p) => `excise-fl3a-${p.date}.pdf`,
  },
  monthly: {
    data: (db, p) => svc.getMonthlyStatementData(db, p.year, p.month),
    html: (meta, d) => svc.buildMonthlyPdfHtml(meta, d),
    file: (p) => `excise-monthly-${p.year}-${String(p.month).padStart(2, '0')}.pdf`,
  },
  litre: {
    data: (db, p) => svc.getLitreStatementData(db, p.year, p.month),
    html: (meta, d) => svc.buildLitrePdfHtml(meta, d),
    file: (p) => `excise-litre-${p.year}-${String(p.month).padStart(2, '0')}.pdf`,
  },
  chatai: {
    data: (db, p) => svc.getChataiData(db, p.fromDate, p.toDate),
    html: (meta, d) => svc.buildChataiPdfHtml(meta, d),
    file: (p) => `excise-fl3-${p.fromDate}-to-${p.toDate}.pdf`,
  },
  flr4: {
    data: (db, p) => svc.getFLR4Data(db, p.year, p.month),
    html: (meta, d) => svc.buildFlr4PdfHtml(meta, d),
    file: (p) => `excise-flr4-${p.year}-${String(p.month).padStart(2, '0')}.pdf`,
  },
};

// Positional IPC args → param objects (keeps existing preload signatures).
const EXCISE_PARAMS = {
  daily: (date) => ({ date }),
  monthly: (year, month) => ({ year, month }),
  litre: (year, month) => ({ year, month }),
  chatai: (fromDate, toDate) => ({ fromDate, toDate }),
  flr4: (year, month) => ({ year, month }),
};

function buildExciseHtml(kind, params) {
  const spec = EXCISE_DOCS[kind];
  if (!spec) throw new Error(`Unknown excise report: ${kind}`);
  const db = getDb();
  const data = spec.data(db, params || {});
  const meta = svc.getExciseMeta(db);
  return { html: spec.html(meta, data), fileName: spec.file(params || {}) };
}

function all(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

function registerExciseHandlers() {
  // --- Data handlers -------------------------------------------------------

  ipcMain.handle('excise:getDailyRegister', (_, date) => {
    const deny = deniedFor('excise:getDailyRegister');
    if (deny) return deny;
    const db = getDb();
    try {
      return svc.getDailyRegisterData(db, date);
    } catch (e) {
      console.error('excise:getDailyRegister error:', e.message);
      return { date, register: [], warnings: {}, generated_at: new Date().toISOString() };
    }
  });

  ipcMain.handle('excise:getMonthlyStatement', (_, year, month) => {
    const deny = deniedFor('excise:getMonthlyStatement');
    if (deny) return deny;
    const db = getDb();
    try {
      return svc.getMonthlyStatementData(db, year, month);
    } catch (e) {
      console.error('excise:getMonthlyStatement error:', e.message);
      return { year, month, month_name: '', statement: [], warnings: {}, generated_at: new Date().toISOString() };
    }
  });

  ipcMain.handle('excise:getLitreStatement', (_, year, month) => {
    const deny = deniedFor('excise:getLitreStatement');
    if (deny) return deny;
    const db = getDb();
    try {
      return svc.getLitreStatementData(db, year, month);
    } catch (e) {
      console.error('excise:getLitreStatement error:', e.message);
      return { year, month, month_name: '', sections: [], warnings: {}, generated_at: new Date().toISOString() };
    }
  });

  ipcMain.handle('excise:getChatai', (_, fromDate, toDate) => {
    const deny = deniedFor('excise:getChatai');
    if (deny) return deny;
    const db = getDb();
    try {
      return svc.getChataiData(db, fromDate, toDate);
    } catch (e) {
      console.error('excise:getChatai error:', e.message);
      return { from_date: fromDate, to_date: toDate, sections: [], warnings: {}, generated_at: new Date().toISOString() };
    }
  });

  ipcMain.handle('excise:getFLR4', (_, year, month) => {
    const deny = deniedFor('excise:getFLR4');
    if (deny) return deny;
    const db = getDb();
    try {
      return svc.getFLR4Data(db, year, month);
    } catch (e) {
      console.error('excise:getFLR4 error:', e.message);
      return { year, month, month_name: '', columns: [], rows: [], warnings: {}, generated_at: new Date().toISOString() };
    }
  });

  ipcMain.handle('excise:getDateRange', () => {
    const deny = deniedFor('excise:getDateRange');
    if (deny) return deny;
    const db = getDb();
    try {
      return all(db, `
        SELECT DISTINCT date(created_at) as date
        FROM stock_movements
        WHERE inventory_item_id IN (
          SELECT id FROM inventory_items WHERE is_liquor = 1
        ) ${hasColumn(db, 'stock_movements', 'reason') ? "AND COALESCE(reason,'') != 'sale_ntp'" : ''}
        ORDER BY date DESC
        LIMIT 90
      `);
    } catch (e) {
      console.error('excise:getDateRange error:', e.message);
      return [];
    }
  });

  // --- PDF export handlers -------------------------------------------------

  const exportDoc = (kind, title) => async (event, ...args) => {
    try {
      // Remote calls carry the output marker as a trailing arg — strip it
      // before positional params are built.
      let out = null;
      if (args.length && args[args.length - 1] && args[args.length - 1].__hbdOutput) {
        out = args.pop().__hbdOutput;
      }
      const params = EXCISE_PARAMS[kind](...args);
      const { html, fileName } = buildExciseHtml(kind, params);
      if (event.__lan) {
        if (out === 'html') return { success: true, printable: true, html };
        if (out === 'data') {
          const buf = await htmlToPdfBuffer(html, { landscape: true });
          return fileOut(buf, fileName, 'application/pdf');
        }
        return REMOTE_NEEDS_MODE();
      }
      const win = BrowserWindow.fromWebContents(event.sender);
      return await savePdfWithDialog(win, html, {
        title, defaultName: fileName, pdfOptions: { landscape: true },
      });
    } catch (e) {
      console.error(`excise:export ${kind} error:`, e.message);
      return { success: false, error: e.message };
    }
  };

  ipcMain.handle('excise:exportDailyPDF', exportDoc('daily', 'Export FL-3A Daily Register PDF'));
  ipcMain.handle('excise:exportMonthlyPDF', exportDoc('monthly', 'Export Month-wise Statement PDF'));
  ipcMain.handle('excise:exportLitrePDF', exportDoc('litre', 'Export Litre-wise Summary PDF'));
  ipcMain.handle('excise:exportChataiPDF', exportDoc('chatai', 'Export FL-3 Period Register PDF'));
  ipcMain.handle('excise:exportFLR4PDF', exportDoc('flr4', 'Export FLR-4 Monthly Return PDF'));

  // excise:print — same HTML as the PDF, shown in the in-app preview window
  // (Print button there opens the OS dialog). kind: 'daily' | 'monthly' |
  // 'litre' | 'chatai' | 'flr4'; params per kind.
  ipcMain.handle('excise:print', async (_event, kind, params, out) => {
    try {
      const { html } = buildExciseHtml(kind, params || {});
      if (_event.__lan) {
        const mode = out && out.__hbdOutput;
        if (mode === 'html') return { success: true, printable: true, html };
        if (mode === 'data') {
          const buf = await htmlToPdfBuffer(html, { landscape: true });
          return fileOut(buf, 'excise-report.pdf', 'application/pdf');
        }
        return REMOTE_NEEDS_MODE();
      }
      return await previewHtml(html, { landscape: true, title: 'Excise Report — Print Preview' });
    } catch (e) {
      console.error('excise:print error:', e.message);
      return { success: false, error: e.message };
    }
  });

  // --- SCM portal "Multiple Sales Entry" file -------------------------------
  // Preview = same data the xlsx will contain (+ missing-code warnings).
  // Export writes the SCM upload template: Sale Date | Local Item Code |
  // Brand Name | Size | Quantity(Case) | Quantity(Loose Bottle).
  ipcMain.handle('excise:scmSalesPreview', (_, date) => {
    const deny = deniedFor('excise:scmSalesPreview');
    if (deny) return deny;
    const db = getDb();
    try {
      return { success: true, ...svc.getScmSalesFileData(db, date) };
    } catch (e) {
      console.error('excise:scmSalesPreview error:', e.message);
      return { success: false, error: e.message, rows: [], missing: [] };
    }
  });

  ipcMain.handle('excise:exportScmSales', async (event, date) => {
    const deny = deniedFor('excise:exportScmSales');
    if (deny) return deny;
    try {
      const db = getDb();
      const data = svc.getScmSalesFileData(db, date);
      if (!data.rows.length) {
        return { success: false, error: 'No coded sales for this date', missing: data.missing };
      }
      // MM/DD/YYYY — matches the portal's sample file.
      const [y, m, d] = String(date).split('-');
      const saleDate = `${m}/${d}/${y}`;
      const sheet = [
        ['Sale Date', 'Local Item Code', 'Brand Name', 'Size', 'Quantity(Case)', 'Quantity(Loose Bottle)'],
        ...data.rows.map(r => [saleDate, r.code, r.brand, r.size_label, '', r.sold_bottles]),
      ];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheet), 'Sheet1');
      const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
      if (event.__lan) {
        // This channel was already lan:true — without the gate remote calls
        // crashed on event.sender. fileOut keeps the bytes client-side.
        return { ...fileOut(buf, `scm-sales-${date}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), missing: data.missing, rows_written: data.rows.length };
      }
      const win = BrowserWindow.fromWebContents(event.sender);
      const res = await saveBufferWithDialog(win, buf, {
        title: 'Export SCM Daily Sales File',
        defaultName: `scm-sales-${date}.xlsx`,
        ext: 'xlsx',
        filterName: 'Excel Workbook',
      });
      return { ...res, missing: data.missing, rows_written: data.rows.length };
    } catch (e) {
      console.error('excise:exportScmSales error:', e.message);
      return { success: false, error: e.message };
    }
  });

  // NOTE: Himachal Pradesh excise handlers intentionally not merged —
  // they belong to the HP excise module (HpExciseService/HpExciseDocs)
  // which is a separate feature stack, not part of the LAN tablet cherry-pick.
}

module.exports = { registerExciseHandlers };
