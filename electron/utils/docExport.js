// electron/utils/docExport.js
// Unified document export primitives — one pipeline for every report in the
// app: HTML → PDF buffer / system print dialog / save-dialog file write.
//
// Two window modes, mirroring the proven billing/excise patterns:
//   - PDF: offscreen BrowserWindow + webContents.printToPDF (no printer needed)
//   - Print: hidden (non-offscreen) BrowserWindow + webContents.print({silent:false})
//     which opens the OS print dialog so the user picks printer/copies/duplex.
const { BrowserWindow, dialog, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');

function downloadsPath(fileName) {
  return path.join(process.env.USERPROFILE || '', 'Downloads', fileName);
}

// Render HTML in an offscreen window and return the PDF as a Buffer.
async function htmlToPdfBuffer(html, pdfOptions = {}) {
  const pdfWindow = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: false, offscreen: true },
  });
  try {
    await pdfWindow.loadURL(`data:text/html;charset=UTF-8,${encodeURIComponent(html)}`);
    return await pdfWindow.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      marginsType: 1,
      landscape: false,
      ...pdfOptions,
    });
  } finally {
    if (!pdfWindow.isDestroyed()) pdfWindow.destroy();
  }
}

// Save-dialog → render → write PDF. Returns {success, path} or {success:false, canceled}.
async function savePdfWithDialog(win, html, { title, defaultName, pdfOptions = {} }) {
  const saveResult = await dialog.showSaveDialog(win, {
    title: title || 'Export PDF',
    defaultPath: downloadsPath(defaultName || 'document.pdf'),
    filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
  });
  if (saveResult.canceled || !saveResult.filePath) {
    return { success: false, canceled: true };
  }
  const buffer = await htmlToPdfBuffer(html, pdfOptions);
  fs.writeFileSync(saveResult.filePath, buffer);
  return { success: true, path: saveResult.filePath };
}

// Save-dialog → write text content (CSV/JSON/etc). Same UX as PDF export.
async function saveTextWithDialog(win, content, { title, defaultName, ext = 'csv', filterName = 'CSV File' }) {
  const saveResult = await dialog.showSaveDialog(win, {
    title: title || 'Export File',
    defaultPath: downloadsPath(defaultName || `export.${ext}`),
    filters: [{ name: filterName, extensions: [ext] }],
  });
  if (saveResult.canceled || !saveResult.filePath) {
    return { success: false, canceled: true };
  }
  // UTF-8 BOM — without it Excel opens CSVs as ANSI and mangles ₹/—,
  // which then round-trips back as mojibake on import.
  const withBom = String(content).charCodeAt(0) === 0xFEFF ? String(content) : '\uFEFF' + String(content);
  fs.writeFileSync(saveResult.filePath, withBom, 'utf8');
  return { success: true, path: saveResult.filePath };
}

// Save-dialog → write binary content (xlsx/etc). Same UX as PDF export.
async function saveBufferWithDialog(win, buffer, { title, defaultName, ext = 'xlsx', filterName = 'Excel Workbook' }) {
  const saveResult = await dialog.showSaveDialog(win, {
    title: title || 'Export File',
    defaultPath: downloadsPath(defaultName || `export.${ext}`),
    filters: [{ name: filterName, extensions: [ext] }],
  });
  if (saveResult.canceled || !saveResult.filePath) {
    return { success: false, canceled: true };
  }
  fs.writeFileSync(saveResult.filePath, buffer);
  return { success: true, path: saveResult.filePath };
}

// Print HTML through the OS print dialog (silent:false) so the user controls
// printer, copies, orientation and duplex. Hidden window — NOT offscreen,
// because offscreen rendering cannot reach real printers.
async function printHtml(html, printOptions = {}) {
  const printWindow = new BrowserWindow({
    width: 800,
    height: 600,
    show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true },
  });
  try {
    await printWindow.loadURL(`data:text/html;charset=UTF-8,${encodeURIComponent(html)}`);
    await Promise.race([
      new Promise((resolve, reject) => {
        printWindow.webContents.print(
          { silent: false, printBackground: true, ...printOptions },
          (success, reason) => {
            if (success) resolve();
            else reject(new Error(reason || 'Print cancelled'));
          }
        );
      }),
      // The system dialog can legitimately stay open for a while — generous
      // timeout so a slow user isn't killed mid-print.
      new Promise((_, reject) => setTimeout(() => reject(new Error('Print timeout')), 120000)),
    ]);
    return { success: true };
  } finally {
    if (!printWindow.isDestroyed()) printWindow.destroy();
  }
}

// ---------------------------------------------------------------------------
// In-app print preview (Option B)
// Electron strips Chromium's print-preview UI and can't embed PDFs, so the
// preview is the SAME report HTML in a visible window: .sheet sections render
// as page cards, a fixed toolbar offers Print / zoom / Close. Toolbar buttons
// call window.pv.* (previewPreload.js) → webContents.print keeps
// printBackground + landscape — identical output to the old direct print.
// ---------------------------------------------------------------------------

const PREVIEW_BAR = `
<div class="pv-bar">
  <span class="pv-title">Print Preview</span>
  <button type="button" onclick="var p=document.querySelector('.pv-pages');p.style.zoom=(parseFloat(p.style.zoom||1)-0.1).toFixed(2)">&#8722;</button>
  <button type="button" onclick="var p=document.querySelector('.pv-pages');p.style.zoom=(parseFloat(p.style.zoom||1)+0.1).toFixed(2)">+</button>
  <button type="button" class="pv-print" onclick="window.pv.print()">Print</button>
  <button type="button" onclick="window.pv.close()">Close</button>
</div>`;

const previewCss = (landscape, pageWidth) => `
@media screen {
  body { background: #525659 !important; margin: 0; }
  .pv-bar { position: fixed; top: 0; left: 0; right: 0; height: 44px; z-index: 9999;
    background: #323639; display: flex; align-items: center; gap: 8px; padding: 0 16px;
    font-family: 'Segoe UI', Arial, sans-serif; box-shadow: 0 2px 6px rgba(0,0,0,.4); }
  .pv-title { color: #e8e8e8; font-size: 13px; font-weight: 600; margin-right: auto; }
  .pv-bar button { background: #4a4d50; color: #fff; border: none; border-radius: 4px;
    padding: 6px 14px; font-size: 12px; cursor: pointer; }
  .pv-bar button:hover { background: #5c6063; }
  .pv-bar .pv-print { background: #f59e0b; color: #1a1a1a; font-weight: 700; }
  .pv-bar .pv-print:hover { background: #fbbf24; }
  .pv-pages { width: ${pageWidth || (landscape ? '283mm' : '196mm')}; margin: 60px auto 24px; }
  .pv-pages > .sheet { background: #fff; padding: 7mm; margin-bottom: 16px;
    box-shadow: 0 2px 8px rgba(0,0,0,.5); box-sizing: border-box; }
  .pv-pages:not(:has(> .sheet)) { background: #fff; padding: 10mm;
    box-shadow: 0 2px 8px rgba(0,0,0,.5); box-sizing: border-box; }
}
@media print { .pv-bar { display: none !important; } }
`;

// One-time IPC for preview toolbar buttons — prints/closes the sender window.
let pvIpcReady = false;
function ensurePreviewIpc() {
  if (pvIpcReady) return;
  pvIpcReady = true;
  ipcMain.on('pv:print', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win) return;
    e.sender.print(
      { silent: false, printBackground: true, landscape: !!win.__pvLandscape },
      () => { /* user cancelled or finished — window stays open for reprints */ }
    );
  });
  ipcMain.on('pv:close', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (win) win.close();
  });
}

// Open the report HTML in a visible preview window. Resolves once the window
// is up — the window self-manages (reprint, zoom, close) from there.
async function previewHtml(html, { landscape = false, title = 'Print Preview', pageWidth = '' } = {}) {
  ensurePreviewIpc();
  const previewWindow = new BrowserWindow({
    width: 1180,
    height: 820,
    show: false,
    autoHideMenuBar: true,
    title,
    webPreferences: {
      preload: path.join(__dirname, 'previewPreload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  previewWindow.__pvLandscape = landscape;
  const withPreview = String(html)
    .replace(/<\/head>/i, `<style>${previewCss(landscape, pageWidth)}</style></head>`)
    .replace(/<body([^>]*)>/i, `<body$1>${PREVIEW_BAR}<div class="pv-pages" style="zoom:${/^(58|80)mm$/.test(pageWidth) ? '1.35' : '1'}">`)
    .replace(/<\/body>/i, `</div></body>`);
  await previewWindow.loadURL(`data:text/html;charset=UTF-8,${encodeURIComponent(withPreview)}`);
  previewWindow.show();
  return { success: true };
}

module.exports = {
  downloadsPath,
  htmlToPdfBuffer,
  savePdfWithDialog,
  saveTextWithDialog,
  saveBufferWithDialog,
  printHtml,
  previewHtml,
};
