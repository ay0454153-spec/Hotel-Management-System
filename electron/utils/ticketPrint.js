// electron/utils/ticketPrint.js
// Kitchen/bar production ticket printing — station-routed silent printing.
// Mirrors the receipt pipeline in ipc/billing.js (hidden BrowserWindow +
// webContents.print) but renders a compact prep ticket instead of a fiscal
// receipt: no prices, no tax, no QR — station header, ticket #, table and
// qty × item lines only.

const { liveTableLabelSql } = require('./tableLabel');

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// station: 'kitchen' | 'bar' — controls header text and whether the
// per-line peg_size badge is rendered (bar tickets only).
function buildTicketHTML({ station, ticketLabel, tableLabel, items, createdAt, paperSize }) {
  const widthMm = paperSize === '58mm' ? 58 : 80;
  const isBar = station === 'bar';
  const title = isBar ? '** BAR ORDER **' : '** KITCHEN ORDER **';
  const time = createdAt ? new Date(createdAt) : new Date();
  const timeStr = time.toLocaleString('en-IN', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true,
  });

  const rows = (items || []).map(i => `
    <tr>
      <td class="qty">${esc(i.quantity)}</td>
      <td class="x">×</td>
      <td class="name">${esc(i.item_name || i.name || '')}${isBar && i.peg_size ? ` <span class="peg">${esc(i.peg_size)}</span>` : ''}</td>
    </tr>`).join('');

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  @page { margin: 0; }
  body {
    width: ${widthMm}mm;
    font-family: 'Courier New', monospace;
    font-size: 13px;
    color: #000;
    padding: 4mm 2mm;
    -webkit-print-color-adjust: exact;
  }
  .station { text-align: center; font-size: 17px; font-weight: bold; letter-spacing: 1px; }
  .ticket { text-align: center; font-size: 12px; margin-top: 1mm; }
  .sep { border-top: 1px dashed #000; margin: 2mm 0; }
  .meta { font-size: 15px; font-weight: bold; }
  .meta .time { font-size: 11px; font-weight: normal; }
  table { width: 100%; border-collapse: collapse; }
  td { vertical-align: top; padding: 1.2mm 0; }
  .qty { width: 9mm; font-size: 16px; font-weight: bold; text-align: right; }
  .x { width: 4mm; text-align: center; }
  .name { font-size: 13px; word-break: break-word; }
  .peg { font-size: 11px; font-weight: bold; }
</style></head><body>
  <div class="station">${title}</div>
  <div class="ticket">${esc(ticketLabel || '')}</div>
  <div class="sep"></div>
  <div class="meta">TABLE: ${esc(tableLabel || '—')}</div>
  <div class="meta"><span class="time">${esc(timeStr)}</span></div>
  <div class="sep"></div>
  <table>${rows}</table>
  <div class="sep"></div>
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
async function printTicket(db, { station, ticketLabel, tableLabel, items }) {
  const printers = resolvePrinters(db, station);
  if (printers === null) return { printed: false, skipped: true };
  if (!items || items.length === 0) return { printed: false, skipped: true };

  const paperSize = getSetting(db, 'thermal_paper_size') || '80mm';
  const html = buildTicketHTML({ station, ticketLabel, tableLabel, items, createdAt: new Date().toISOString(), paperSize });

  const { BrowserWindow } = require('electron');
  const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
  const errors = [];

  for (const printerName of printers) {
    let printWin = null;
    try {
      printWin = new BrowserWindow({ width: 400, height: 800, show: false, webPreferences: { nodeIntegration: false, contextIsolation: true } });
      await printWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);

      await Promise.race([
        new Promise((resolve, reject) => {
          printWin.webContents.print(
            {
              silent: true,
              printBackground: true,
              deviceName: printerName || undefined,
              copies: 1,
              pageSize: { width: paperSize === '58mm' ? 58000 : 80000, height: 200000 },
            },
            (success, reason) => (success ? resolve() : reject(new Error(reason || 'Print failed')))
          );
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Ticket print timeout')), 15000)),
      ]);

      printWin.close();
      printWin = null;
    } catch (err) {
      if (printWin) { try { printWin.close(); } catch (_) {} }
      errors.push(printerName ? `"${printerName}": ${err.message}` : err.message);
    }
  }

  if (win && !win.isDestroyed()) win.focus();
  if (errors.length === printers.length) return { printed: false, error: errors.join(' · ') };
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
