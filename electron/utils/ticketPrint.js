// electron/utils/ticketPrint.js
// Kitchen/bar production ticket printing — station-routed silent printing.
// Mirrors the receipt pipeline in ipc/billing.js (hidden BrowserWindow +
// webContents.print) but renders a compact prep ticket instead of a fiscal
// receipt: no prices, no tax, no QR — station header, ticket #, table and
// qty × item lines only.

const { liveTableLabelSql } = require('./tableLabel');
const { isVirtualPrinter } = require('./silentPrint');

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// station: 'kitchen' | 'bar' — controls header text and whether the
// per-line peg_size badge is rendered (bar tickets only).
// Compact layout: 2-line header, table+time share ONE meta line, item
// notes print under their item (kot_items.notes / bar_order_items.notes),
// reprints keep the original created_at and carry a REPRINT tag.
function buildTicketHTML({ station, ticketLabel, tableLabel, items, createdAt, paperSize, reprint }) {
  const widthMm = paperSize === '58mm' ? 58 : 80;
  const isBar = station === 'bar';
  const title = isBar ? 'BAR ORDER' : 'KITCHEN ORDER';
  const time = createdAt ? new Date(createdAt) : new Date();
  const timeStr = time.toLocaleString('en-IN', {
    hour: '2-digit', minute: '2-digit', hour12: true,
  });
  const dateStr = time.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });

  const rows = (items || []).map(i => `
    <tr>
      <td class="qty">${esc(i.quantity)}</td>
      <td class="x">×</td>
      <td class="name">${esc(i.item_name || i.name || '')}${isBar && i.peg_size ? ` <span class="peg">${esc(i.peg_size)}</span>` : ''}${i.notes ? `<div class="note">↳ ${esc(i.notes)}</div>` : ''}</td>
    </tr>`).join('');

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  @page { margin: 0; }
  body {
    width: ${widthMm}mm;
    font-family: 'Cascadia Mono', 'Cascadia Code', 'Consolas', 'Lucida Console', 'Courier New', monospace;
    font-size: 12px;
    font-weight: 600;
    color: #000;
    padding: 1.5mm 2.5mm 2mm;
    line-height: 1.25;
    -webkit-print-color-adjust: exact;
  }
  /* Station — inverted band, the one thing the rail must scan instantly. */
  .station { background: #000; color: #fff; text-align: center; font-size: 15px;
             font-weight: 900; letter-spacing: 1.5px; text-transform: uppercase;
             padding: 2px 1px; }
  .ticket { text-align: center; font-size: 11px; font-weight: 700; margin-top: 0.8mm; }
  .sep { border-top: 1px dashed #000; margin: 1mm 0; }
  .meta { display: flex; justify-content: space-between; align-items: baseline; }
  .meta .tbl { font-size: 15px; font-weight: 900; }
  .meta .time { font-size: 10px; font-weight: 700; }
  table { width: 100%; border-collapse: collapse; }
  td { vertical-align: top; padding: 0.5mm 0; }
  .qty { width: 8mm; font-size: 16px; font-weight: 900; text-align: right; }
  .x { width: 4mm; text-align: center; font-weight: 700; }
  .name { font-size: 13px; font-weight: 700; word-break: break-word; }
  .peg { font-size: 10px; font-weight: 900; }
  .note { font-size: 10px; font-weight: 400; font-style: italic; margin-left: 3mm; }
  .cut { text-align: center; letter-spacing: 4px; font-size: 10px; margin-top: 1mm; }
</style></head><body>
  <div class="station">${title}</div>
  <div class="ticket">${esc(ticketLabel || '')}${reprint ? ' · REPRINT' : ''}</div>
  <div class="sep"></div>
  <div class="meta"><span class="tbl">${esc(tableLabel || '—')}</span><span class="time">${esc(dateStr)} ${esc(timeStr)}</span></div>
  <div class="sep"></div>
  <table>${rows}</table>
  <div class="cut">&#9986; - - - - - - - -</div>
</body></html>`;
}

function getSetting(db, key) {
  const s = db.prepare('SELECT value FROM settings WHERE key=?');
  s.bind([key]);
  s.step();
  const v = s.getAsObject()?.value;
  s.free();
  return v;
}

// Resolves the printer LIST for a station (multi-printer routing):
//   enabled flag off        → null (caller skips printing entirely)
//   station name(s) set     → comma-separated list, one copy per printer
//   station list empty      → [thermal_printer_name] (receipt printer)
//   still empty             → [''] meaning OS default printer
function resolvePrinters(db, station) {
  const enabledKey = station === 'bar' ? 'bar_print_enabled' : 'kot_print_enabled';
  const nameKey = station === 'bar' ? 'bar_printer_name' : 'kot_printer_name';
  if (getSetting(db, enabledKey) === 'false') return null;
  const names = (getSetting(db, nameKey) || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  if (names.length) return names;
  return [getSetting(db, 'thermal_printer_name') || ''];
}

// Prints one production ticket on EVERY resolved printer for the station.
// Never throws — returns { printed: true } when at least one device accepted
// the job, or { printed: false, error } listing the failures, so callers can
// attach a warning without failing the ticket itself.
// tableLabel: pre-resolved "T5" / "TAKEAWAY" style string.
async function printTicket(db, { station, ticketLabel, tableLabel, items, createdAt, reprint }) {
  const printers = resolvePrinters(db, station);
  if (printers === null) return { printed: false, skipped: true };
  if (!items || items.length === 0) return { printed: false, skipped: true };

  const paperSize = getSetting(db, 'thermal_paper_size') || '80mm';
  const html = buildTicketHTML({ station, ticketLabel, tableLabel, items, createdAt: createdAt || new Date().toISOString(), paperSize, reprint });

  const { BrowserWindow, app } = require('electron');
  const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];

  // Forensics: a dead/broken printer queue can fault Chromium's print pipeline
  // BELOW the JS layer — no exception survives to any catch. Leave a breadcrumb
  // naming the exact device so post-crash diagnosis identifies it instantly.
  const logAttempt = (name) => {
    try {
      const fs = require('fs');
      const p = require('path');
      fs.appendFileSync(
        p.join(app.getPath('userData'), 'print-debug.log'),
        `${new Date().toISOString()} ${ticketLabel || 'ticket'} -> "${name || '(default)'}"\n`
      );
    } catch (_) { /* never block printing on logging */ }
  };

  // Validate requested names against the OS printer list. Printing to a
  // deviceName Windows can't resolve can crash the process outright; skip
  // those and fall back to the system default if EVERY requested name is bad,
  // so the ticket still lands on paper somewhere.
  let installed = null;
  let installedNames = null;
  try {
    const wc = (win && win.webContents) || BrowserWindow.getAllWindows()[0]?.webContents;
    if (wc) {
      installed = await wc.getPrintersAsync();
      installedNames = new Set(installed.map(pr => pr.name));
    }
  } catch (_) { installed = null; installedNames = null; }

  const targets = [];
  const invalidNames = [];
  const virtualNames = [];
  for (const n of printers) {
    if (!n) {
      // OS default requested (no station printer configured). Resolve the
      // real default name so a virtual default is guarded the same way —
      // Chromium can't be trusted to pick a safe one on its own.
      const def = installed && (installed.find(p => p.isDefault) || installed[0]);
      if (def && isVirtualPrinter(def.name)) virtualNames.push(def.name);
      else targets.push(def ? def.name : '');
    }
    // A silent job to a dialog-driven virtual driver (PDF/OneNote/AnyDesk …)
    // pops a hidden Save-As or faults the native pipeline — never risk it.
    else if (isVirtualPrinter(n)) virtualNames.push(n);
    // A stored name that isn't installed — or can't be verified because
    // enumeration failed — can kill the process in the native print path.
    else if (!installedNames || !installedNames.has(n)) invalidNames.push(n);
    else targets.push(n);
  }
  if (targets.length === 0 && (invalidNames.length || virtualNames.length)) {
    // Everything requested was unsafe — land on the OS default, but only if
    // it's a real installed device. No printer list at all: last-resort ''
    // (Chromium resolves the default itself).
    const def = installed && (installed.find(p => p.isDefault) || installed[0]);
    if (def && !isVirtualPrinter(def.name)) targets.push(def.name);
    else if (def) virtualNames.push(def.name);
    else targets.push('');
  }

  const errors = [];
  let successCount = 0;

  for (const printerName of targets) {
    let printWin = null;
    let printIssued = false;
    let printSettled = false;
    try {
      logAttempt(printerName);
      printWin = new BrowserWindow({ width: 400, height: 800, show: false, webPreferences: { nodeIntegration: false, contextIsolation: true } });
      await printWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);

      await Promise.race([
        new Promise((resolve, reject) => {
          printIssued = true;
          printWin.webContents.print(
            {
              silent: true,
              printBackground: true,
              deviceName: printerName || undefined,
              copies: 1,
              // 297mm = the driver's native roll form (same as receipts);
              // a non-standard height can fault thermal drivers mid-spool.
              pageSize: { width: paperSize === '58mm' ? 58000 : 80000, height: 297000 },
              margins: { marginType: 'custom', top: 0, bottom: 0, left: 0, right: 0 },
            },
            (success, reason) => {
              // Close only from inside the callback — the native print job is
              // done by now, so destroying the WebContents is safe.
              printSettled = true;
              try { if (printWin && !printWin.isDestroyed()) printWin.close(); } catch (_) {}
              success ? resolve() : reject(new Error(reason || 'Print failed'));
            }
          );
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Ticket print timeout')), 15000)),
      ]);

      successCount++;
      printWin = null;
    } catch (err) {
      // NEVER destroy the window while the native print call is still
      // in-flight — closing a WebContents with a pending print job crashes
      // the whole process (Chromium use-after-free). If the callback already
      // ran, or print was never issued, closing is safe; otherwise leave the
      // hidden window for the callback (or a long-stop sweeper) to destroy.
      if (printWin && !printWin.isDestroyed()) {
        const w = printWin;
        if (printSettled || !printIssued) {
          try { w.close(); } catch (_) {}
        } else {
          const sweep = setTimeout(() => { try { if (!w.isDestroyed()) w.destroy(); } catch (_) {} }, 120000);
          if (sweep.unref) sweep.unref();
        }
      }
      errors.push(printerName ? `"${printerName}": ${err.message}` : err.message);
    }
  }

  if (invalidNames.length) {
    errors.push(`not installed/unverifiable, skipped: ${invalidNames.map(n => `"${n}"`).join(', ')}`);
  }
  if (virtualNames.length) {
    errors.push(`virtual driver (silent print unsafe), skipped: ${virtualNames.map(n => `"${n}"`).join(', ')}`);
  }

  if (win && !win.isDestroyed()) win.focus();
  if (successCount === 0) return { printed: false, error: errors.join(' · ') || 'Print failed' };
  // Partial success still counts as printed — warn about the devices that failed.
  if (errors.length) return { printed: true, error: `partial: ${errors.join(' · ')}` };
  return { printed: true };
}

// Small helper for callers: resolves "T5 · Ground Floor" or "TAKEAWAY" style
// label from a table_id (nullable).
function resolveTableLabel(db, tableId, orderType) {
  if (!tableId) {
    return orderType === 'delivery' ? 'DELIVERY' : orderType === 'takeaway' ? 'TAKEAWAY' : 'QUICK';
  }
  const s = db.prepare(`SELECT ${liveTableLabelSql('t')} as table_number, t.floor_name FROM tables t WHERE t.id=?`);
  s.bind([tableId]);
  s.step();
  const t = s.getAsObject();
  s.free();
  if (!t || !t.table_number) return `Table ${tableId}`;
  return t.floor_name ? `${t.table_number} · ${t.floor_name}` : String(t.table_number);
}

module.exports = { buildTicketHTML, printTicket, resolveTableLabel, resolvePrinters };
