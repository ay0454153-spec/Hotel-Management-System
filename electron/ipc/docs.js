// electron/ipc/docs.js
// Generic document export channels — any screen sends a doc descriptor
// (see services/docs/genericDoc.js) and gets a branded A4 PDF, a real
// print, or a save-dialog CSV. Adding a new printable report needs ZERO
// new IPC code — just a descriptor from the renderer.
const { ipcMain, BrowserWindow } = require('electron');
const { getDb } = require('../../database/db');
const { getBizMeta, buildGenericDocHtml } = require('../../services/docs/genericDoc');
const { savePdfWithDialog, saveTextWithDialog, saveBufferWithDialog, previewHtml, htmlToPdfBuffer } = require('../utils/docExport');

// Remote callers (client PCs, /app/ tablets) carry no Electron window — the
// host can't pop dialogs or previews for them. They pass __hbdOutput and get
// the rendered HTML or file bytes back instead.
const REMOTE_NEEDS_MODE = () => ({ success: false, error: 'Remote clients must pass an output mode' });
const fileOut = (buf, fileName, mime) => ({ success: true, fileOut: { b64: Buffer.from(buf).toString('base64'), fileName, mime } });
const XLSX = require('xlsx');
const { buildThermalDocHtml } = require('../../services/docs/thermalDoc');
const { thermalPrintSettings, silentPrintHtml } = require('../utils/silentPrint');

function senderWindow(event) {
  return BrowserWindow.fromWebContents(event.sender) || BrowserWindow.getAllWindows()[0];
}

function buildHtml(doc) {
  const biz = getBizMeta(getDb());
  return buildGenericDocHtml(biz, doc || {});
}

function safeFileName(name, ext) {
  const base = String(name || 'report').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'report';
  return `HotelBarDost_${base}.${ext}`;
}

function registerDocsHandlers() {
  // docs:pdf — descriptor → branded A4 PDF via save dialog.
  ipcMain.handle('docs:pdf', async (event, doc, fileName, out) => {
    try {
      const html = buildHtml(doc);
      if (event.__lan) {
        const mode = out && out.__hbdOutput;
        if (mode === 'html') return { success: true, printable: true, html };
        if (mode === 'data') {
          const buf = await htmlToPdfBuffer(html, { landscape: !!doc?.landscape });
          return fileOut(buf, safeFileName(fileName || doc?.title, 'pdf'), 'application/pdf');
        }
        return REMOTE_NEEDS_MODE();
      }
      return await savePdfWithDialog(senderWindow(event), html, {
        title: `Export ${doc?.title || 'Report'} PDF`,
        defaultName: safeFileName(fileName || doc?.title, 'pdf'),
        pdfOptions: { landscape: !!doc?.landscape },
      });
    } catch (e) {
      console.error('docs:pdf error:', e.message);
      return { success: false, error: e.message };
    }
  });

  // docs:print — same HTML → in-app preview window (Print button there opens
  // the OS dialog so the user picks printer/duplex).
  ipcMain.handle('docs:print', async (event, doc, out) => {
    try {
      const html = buildHtml(doc);
      if (event.__lan) {
        const mode = out && out.__hbdOutput;
        if (mode === 'html') return { success: true, printable: true, html };
        if (mode === 'data') {
          const buf = await htmlToPdfBuffer(html, { landscape: !!doc?.landscape });
          return fileOut(buf, safeFileName(doc?.title, 'pdf'), 'application/pdf');
        }
        return REMOTE_NEEDS_MODE();
      }
      return await previewHtml(html, { landscape: !!doc?.landscape, title: `${doc?.title || 'Report'} — Print Preview` });
    } catch (e) {
      console.error('docs:print error:', e.message);
      return { success: false, error: e.message };
    }
  });

  // docs:printThermal — descriptor → 58/80mm receipt-roll layout → preview
  // window (same pv-bar as A4 print). Print inside the preview opens the OS
  // dialog — user picks the thermal printer; paper size rides
  // thermal_paper_size.
  ipcMain.handle('docs:printThermal', async (event, doc, out) => {
    try {
      const db = getDb();
      const biz = getBizMeta(db);
      const opts = thermalPrintSettings(db);
      const html = buildThermalDocHtml(biz, doc || {}, opts.paperSize);
      if (event.__lan) {
        const mode = out && out.__hbdOutput;
        if (mode === 'html') return { success: true, printable: true, html };
        if (mode === 'data') {
          const buf = await htmlToPdfBuffer(html);
          return fileOut(buf, safeFileName(doc?.title, 'pdf'), 'application/pdf');
        }
        return REMOTE_NEEDS_MODE();
      }
      return await previewHtml(html, {
        pageWidth: opts.paperSize === '58mm' ? '58mm' : '80mm',
        title: `${doc?.title || 'Report'} — ${opts.paperSize} Print Preview`,
      });
    } catch (e) {
      console.error('docs:printThermal error:', e.message);
      return { success: false, error: e.message };
    }
  });

  // docs:printThermalDirect — same 58/80mm layout, but prints STRAIGHT to the
  // configured thermal printer (silent; OS dialog only if the resolved target
  // is a virtual driver). One click, no preview — for paper you always want.
  ipcMain.handle('docs:printThermalDirect', async (_event, doc, out) => {
    try {
      const db = getDb();
      const biz = getBizMeta(db);
      const opts = thermalPrintSettings(db);
      const html = buildThermalDocHtml(biz, doc || {}, opts.paperSize);
      if (_event.__lan) {
        const mode = out && out.__hbdOutput;
        if (mode === 'html') return { success: true, printable: true, html };
        if (mode === 'data') {
          const buf = await htmlToPdfBuffer(html);
          return fileOut(buf, safeFileName(doc?.title, 'pdf'), 'application/pdf');
        }
        return REMOTE_NEEDS_MODE();
      }
      return await silentPrintHtml(html, opts);
    } catch (e) {
      console.error('docs:printThermalDirect error:', e.message);
      return { success: false, error: e.message };
    }
  });

  // docs:saveXlsx — same descriptor → real .xlsx workbook. Title+meta land
  // on a "Summary" sheet; each table becomes its own sheet (head/rows/foot).
  // SheetJS is already bundled for the daily-register export.
  ipcMain.handle('docs:saveXlsx', async (event, doc, fileName, out) => {
    try {
      const wb = XLSX.utils.book_new();
      const metaRows = [];
      if (doc?.title) metaRows.push([String(doc.title)]);
      if (doc?.subtitle) metaRows.push([String(doc.subtitle)]);
      for (const [l, v] of doc?.meta || []) metaRows.push([String(l ?? ''), String(v ?? '')]);
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(metaRows.length ? metaRows : [['Report']]), 'Summary');
      const tables = doc?.tables?.length ? doc.tables : (doc?.head ? [{ head: doc.head, rows: doc.rows, foot: doc.foot }] : []);
      tables.forEach((t, i) => {
        const aoa = [];
        if (t.title) aoa.push([String(t.title)]);
        aoa.push((t.head || []).map(h => String(h?.label ?? h ?? '')));
        for (const r of t.rows || []) aoa.push((Array.isArray(r) ? r : [r]).map(c => c ?? ''));
        for (const r of t.foot || []) aoa.push((Array.isArray(r) ? r : [r]).map(c => c ?? ''));
        const name = String(t.title || `Table ${i + 1}`).replace(/[\\/*?:[\]]/g, ' ').slice(0, 31) || `Table ${i + 1}`;
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), name);
      });
      const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
      if (event.__lan) {
        const mode = out && out.__hbdOutput;
        if (mode === 'data') return fileOut(buf, safeFileName(fileName || doc?.title, 'xlsx'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        return REMOTE_NEEDS_MODE();
      }
      return await saveBufferWithDialog(senderWindow(event), buf, {
        title: 'Export Excel',
        defaultName: safeFileName(fileName || doc?.title, 'xlsx'),
        ext: 'xlsx',
        filterName: 'Excel Workbook',
      });
    } catch (e) {
      console.error('docs:saveXlsx error:', e.message);
      return { success: false, error: e.message };
    }
  });

  // docs:saveCsv — CSV text → save dialog (replaces silent Blob downloads).
  ipcMain.handle('docs:saveCsv', async (event, csvText, fileName, out) => {
    try {
      if (event.__lan) {
        const mode = out && out.__hbdOutput;
        if (mode === 'data') return fileOut(Buffer.from(String(csvText ?? ''), 'utf8'), safeFileName(fileName, 'csv'), 'text/csv');
        return REMOTE_NEEDS_MODE();
      }
      return await saveTextWithDialog(senderWindow(event), String(csvText ?? ''), {
        title: 'Export CSV',
        defaultName: safeFileName(fileName, 'csv'),
        ext: 'csv',
        filterName: 'CSV File',
      });
    } catch (e) {
      console.error('docs:saveCsv error:', e.message);
      return { success: false, error: e.message };
    }

  // docs:saveXlsx — same descriptor → real .xlsx workbook. Title+meta land
  // on a "Summary" sheet; each table becomes its own sheet (head/rows/foot).
  // SheetJS is already bundled for the daily-register export.
  ipcMain.handle('docs:saveXlsx', async (event, doc, fileName) => {
    try {
      const wb = XLSX.utils.book_new();
      const metaRows = [];
      if (doc?.title) metaRows.push([String(doc.title)]);
      if (doc?.subtitle) metaRows.push([String(doc.subtitle)]);
      for (const [l, v] of doc?.meta || []) metaRows.push([String(l ?? ''), String(v ?? '')]);
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(metaRows.length ? metaRows : [['Report']]), 'Summary');
      const tables = doc?.tables?.length ? doc.tables : (doc?.head ? [{ head: doc.head, rows: doc.rows, foot: doc.foot }] : []);
      tables.forEach((t, i) => {
        const aoa = [];
        if (t.title) aoa.push([String(t.title)]);
        aoa.push((t.head || []).map(h => String(h?.label ?? h ?? '')));
        for (const r of t.rows || []) aoa.push((Array.isArray(r) ? r : [r]).map(c => c ?? ''));
        for (const r of t.foot || []) aoa.push((Array.isArray(r) ? r : [r]).map(c => c ?? ''));
        const name = String(t.title || `Table ${i + 1}`).replace(/[\\/*?:[\]]/g, ' ').slice(0, 31) || `Table ${i + 1}`;
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), name);
      });
      const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
      return await saveBufferWithDialog(senderWindow(event), buf, {
        title: 'Export Excel',
        defaultName: safeFileName(fileName || doc?.title, 'xlsx'),
        ext: 'xlsx',
        filterName: 'Excel Workbook',
      });
    } catch (e) {
      console.error('docs:saveXlsx error:', e.message);
      return { success: false, error: e.message };
    }
  });
  });
}

module.exports = { registerDocsHandlers };
