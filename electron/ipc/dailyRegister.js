// electron/ipc/dailyRegister.js
// Thin IPC layer over services/register/DailyRegisterService.js — every rule
// lives in the (electron-free, unit-testable) service; these handlers only
// validate args, call the service, persist, and broadcast.
const { ipcMain, BrowserWindow } = require('electron');
const { getDb, saveDb, flushDbNow } = require('../../database/db');
const svc = require('../../services/register/DailyRegisterService');
const { invalidateStockPools, getExciseMeta } = require('../../services/excise/ExciseReportService');
const { savePdfWithDialog, saveBufferWithDialog, previewHtml, htmlToPdfBuffer } = require('../utils/docExport');

// Remote callers pass __hbdOutput and get HTML or file bytes back — the host
// can't show dialogs/previews for a LAN client.
const fileOut = (buf, fileName, mime) => ({ success: true, fileOut: { b64: Buffer.from(buf).toString('base64'), fileName, mime } });
const { emitChanged } = require('../utils/events');
const { deniedFor, permGate } = require('../utils/guard');
const { requireOwnerPin, requireTxnPin } = require('../utils/pinGuard');
const { writeAudit } = require('../utils/audit');
const XLSX = require('xlsx');

const VALID_DATE = svc.VALID_DATE;

// Persist + notify after any successful write. Stock-affecting commits
// (applyCorrection) flush NOW — same convention as kot/bar/billing stock
// commits — and nudge BarStock via service-changed.
function afterWrite(stockCommit = false) {
  if (stockCommit) flushDbNow(); else saveDb();
  invalidateStockPools();
  emitChanged('daily-register-changed');
  if (stockCommit) emitChanged('service-changed');
}

const bad = (msg) => ({ success: false, error: msg });
const okDate = (d) => VALID_DATE.test(String(d || ''));

function registerDailyRegisterHandlers() {
  // --- reads -------------------------------------------------------------
  ipcMain.handle('dailyRegister:getReport', (_, date) => {
    const deny = deniedFor('dailyRegister:getReport');
    if (deny) return deny;
    try {
      if (!okDate(date)) return { status: 'error', error: 'Bad date — expected YYYY-MM-DD' };
      return svc.getReport(getDb(), date);
    } catch (e) {
      console.error('dailyRegister:getReport error:', e.message);
      return { status: 'error', error: e.message };
    }
  });

  ipcMain.handle('dailyRegister:getDates', () => {
    const deny = deniedFor('dailyRegister:getDates');
    if (deny) return deny;
    try { return svc.getDates(getDb()); }
    catch (e) { console.error('dailyRegister:getDates error:', e.message); return { success: false, error: e.message, dates: [] }; }
  });

  ipcMain.handle('dailyRegister:getCatalog', () => {
    const deny = deniedFor('dailyRegister:getCatalog');
    if (deny) return deny;
    try { return svc.getCatalog(getDb()); }
    catch (e) { console.error('dailyRegister:getCatalog error:', e.message); return { success: false, error: e.message }; }
  });

  ipcMain.handle('dailyRegister:suggestCatalog', () => {
    const deny = deniedFor('dailyRegister:suggestCatalog');
    if (deny) return deny;
    try { return svc.suggestCatalog(getDb()); }
    catch (e) { console.error('dailyRegister:suggestCatalog error:', e.message); return { success: false, error: e.message }; }
  });

  ipcMain.handle('dailyRegister:getHistory', (_, date) => {
    const deny = deniedFor('dailyRegister:getHistory');
    if (deny) return deny;
    try {
      if (!okDate(date)) return bad('Bad date');
      return svc.getHistory(getDb(), date);
    } catch (e) { console.error('dailyRegister:getHistory error:', e.message); return bad(e.message); }
  });

  // --- writes ------------------------------------------------------------
  ipcMain.handle('dailyRegister:addItem', (_, payload) => {
    const deny = deniedFor('dailyRegister:addItem');
    if (deny) return deny;
    const db = getDb();
    try {
      const res = svc.addCatalogItem(db, payload || {});
      if (res.success) afterWrite();
      return res;
    } catch (e) { console.error('dailyRegister:addItem error:', e.message); return bad(e.message); }
  });

  ipcMain.handle('dailyRegister:saveCatalog', (_, payload) => {
    const deny = deniedFor('dailyRegister:saveCatalog');
    if (deny) return deny;
    const db = getDb();
    try {
      const res = svc.saveCatalog(db, payload || {});
      if (res.success) afterWrite();
      return res;
    } catch (e) { console.error('dailyRegister:saveCatalog error:', e.message); return bad(e.message); }
  });

  ipcMain.handle('dailyRegister:savePhysical', (_, payload) => {
    const deny = deniedFor('dailyRegister:savePhysical');
    if (deny) return deny;
    const db = getDb();
    try {
      const p = payload || {};
      if (!okDate(p.date)) return bad('Bad date');
      const res = svc.savePhysical(db, p);
      if (res.success) afterWrite();
      return res;
    } catch (e) { console.error('dailyRegister:savePhysical error:', e.message); return bad(e.message); }
  });

  ipcMain.handle('dailyRegister:countAllAsSystem', (_, payload) => {
    const deny = deniedFor('dailyRegister:countAllAsSystem');
    if (deny) return deny;
    const db = getDb();
    try {
      const p = payload || {};
      if (!okDate(p.date)) return bad('Bad date');
      const res = svc.countAllAsSystem(db, p);
      if (res.success) afterWrite();
      return res;
    } catch (e) { console.error('dailyRegister:countAllAsSystem error:', e.message); return bad(e.message); }
  });

  ipcMain.handle('dailyRegister:applyCorrection', (_, payload) => {
    const deny = deniedFor('dailyRegister:applyCorrection');
    if (deny) return deny;
    const db = getDb();
    try {
      const p = payload || {};
      if (!okDate(p.date)) return bad('Bad date');
      if (!p.idempotencyKey) return bad('Missing idempotency key');
      // Stock-level correction (breakage/theft/count error) — transaction PIN
      // gated like every other stock/money mutation.
      const gate = requireTxnPin(db, p.pin, 'stock_correction');
      if (!gate.ok) return { success: false, error: gate.error, lockedFor: gate.lockedFor };
      const res = svc.applyCorrection(db, { ...p, userId: gate.owner?.id || p.userId || null });
      if (res.success) {
        writeAudit(db, {
          actorId: gate.owner?.id ?? null, actorName: gate.owner?.name ?? null,
          action: 'stock_correction', entityType: 'daily_register',
          entityLabel: p.date,
          detail: String(p.reason || p.note || '').slice(0, 200) || null,
        });
        afterWrite(true); // stock commit → flush now + BarStock refresh
      }
      return res;
    } catch (e) { console.error('dailyRegister:applyCorrection error:', e.message); return bad(e.message); }
  });

  // Missed sale — brand → peg/bottle bill from the register (stock + revenue).
  ipcMain.handle('dailyRegister:getItemSaleOptions', (_, itemId) => {
    const deny = deniedFor('dailyRegister:getItemSaleOptions');
    if (deny) return deny;
    try {
      return svc.getItemSaleOptions(getDb(), itemId);
    } catch (e) {
      console.error('dailyRegister:getItemSaleOptions error:', e.message);
      return { success: false, error: e.message, options: [] };
    }
  });

  ipcMain.handle('dailyRegister:getItemDayBills', (_, payload) => {
    const deny = deniedFor('dailyRegister:getItemDayBills');
    if (deny) return deny;
    try {
      const p = payload || {};
      if (!okDate(p.date)) return { success: false, error: 'Bad date', bills: [] };
      return svc.getItemDayBills(getDb(), p.date, p.itemId);
    } catch (e) {
      console.error('dailyRegister:getItemDayBills error:', e.message);
      return { success: false, error: e.message, bills: [] };
    }
  });

  ipcMain.handle('dailyRegister:createMissedSale', (_, payload) => {
    const deny = deniedFor('dailyRegister:createMissedSale');
    if (deny) return deny;
    const db = getDb();
    try {
      const p = payload || {};
      if (!okDate(p.date)) return bad('Bad date');
      const res = svc.createMissedSale(db, p);
      if (res.success) afterWrite(true); // stock + money commit
      return res;
    } catch (e) {
      console.error('dailyRegister:createMissedSale error:', e.message);
      return bad(e.message);
    }
  });

  // Shift sale — wrong brand was rung: the line is returned (credit note,
  // stock back to counter, Sold unwinds) and the correct item is billed at
  // its own rate. Money moves on both sides → owner PIN, same throttle
  // scope as billing:returnItems.
  ipcMain.handle('dailyRegister:shiftSale', (_, payload) => {
    const deny = deniedFor('dailyRegister:shiftSale');
    if (deny) return deny;
    const db = getDb();
    try {
      const p = payload || {};
      if (!okDate(p.date)) return bad('Bad date');
      const gate = requireTxnPin(db, p.pin, 'sales_return');
      if (!gate.ok) return { success: false, error: gate.error, lockedFor: gate.lockedFor };
      const res = svc.shiftSale(db, { ...p, userId: gate.owner?.id || p.userId || null });
      if (!res?.success) return res;
      writeAudit(db, {
        actorId: gate.owner?.id || null,
        actorName: gate.owner?.name || null,
        action: 'sale_shift', entityType: 'bill', entityId: p.billId,
        entityLabel: res.billNumber || null,
        detail: `line ${p.billItemId} x${p.quantity} → item ${p.toItemId}${p.reason ? ' · ' + String(p.reason).slice(0, 120) : ''}`,
        amount: res.grandTotal,
      });
      afterWrite(true); // stock + money commit → flush now + BarStock refresh
      return res;
    } catch (e) {
      console.error('dailyRegister:shiftSale error:', e.message);
      return bad(e.message);
    }
  });

  // Quick receive — bottles into godown from the register row (TP vs NTP pool).
  ipcMain.handle('dailyRegister:quickReceive', (_, payload) => {
    const deny = deniedFor('dailyRegister:quickReceive');
    if (deny) return deny;
    const db = getDb();
    try {
      const res = svc.quickReceive(db, payload || {});
      if (res.success) afterWrite(true); // stock commit → flush now + BarStock refresh
      return res;
    } catch (e) { console.error('dailyRegister:quickReceive error:', e.message); return bad(e.message); }
  });

  // Record out — breakage/leak/etc write-off from the register row.
  ipcMain.handle('dailyRegister:recordOut', (_, payload) => {
    const deny = deniedFor('dailyRegister:recordOut');
    if (deny) return deny;
    const db = getDb();
    try {
      const res = svc.recordOut(db, payload || {});
      if (res.success) afterWrite(true); // stock commit → flush now + BarStock refresh
      return res;
    } catch (e) { console.error('dailyRegister:recordOut error:', e.message); return bad(e.message); }
  });

  const dayAction = (action, channel, pinCapable) => (_, payload) => {
    const p = payload || {};
    const deny = pinCapable
      ? permGate(channel, p.pin)
      : deniedFor(channel);
    if (deny) return deny;
    const db = getDb();
    try {
      if (!okDate(p.date)) return bad('Bad date');
      const res = svc.setDayStatus(db, { date: p.date, action, userId: p.userId });
      if (res.success) afterWrite();
      return res;
    } catch (e) { console.error(`dailyRegister:${action} error:`, e.message); return bad(e.message); }
  };
  ipcMain.handle('dailyRegister:verifyDay', dayAction('verifyDay', 'dailyRegister:verifyDay'));
  ipcMain.handle('dailyRegister:closeDay', dayAction('closeDay', 'dailyRegister:closeDay'));
  ipcMain.handle('dailyRegister:reopenDay', dayAction('reopenDay', 'dailyRegister:reopenDay', true));

  // --- output ------------------------------------------------------------
  const reportOrError = (date, opts) => {
    if (!okDate(date)) return { err: 'Bad date — expected YYYY-MM-DD' };
    const db = getDb();
    const rep = svc.getReport(db, date);
    if (rep.status !== 'ok') {
      return { err: rep.status === 'setup_required' ? 'Configure the register first' : (rep.error || 'Report unavailable') };
    }
    // Pool scope — exporting from a TP/NTP view dumps only that pool's rows.
    const pool = opts && (opts.pool === 'tp' || opts.pool === 'ntp') ? opts.pool : null;
    if (pool && Array.isArray(rep.items)) {
      const has = (v) => Math.abs(Number(v) || 0) >= 0.0005;
      rep.items = rep.items.filter((r) =>
        [`${pool}_pool`, `${pool}_open`, `${pool}_recv`, `${pool}_sold`, `${pool}_out`].some((f) => has(r[f])));
      rep.pool_scope = pool;
    }
    return { rep, meta: getExciseMeta(db), pool };
  };

  ipcMain.handle('dailyRegister:print', async (_, date, opts, out) => {
    const deny = deniedFor('dailyRegister:print');
    if (deny) return deny;
    try {
      const { rep, meta, err, pool } = reportOrError(date, opts);
      if (err) return bad(err);
      const html = svc.buildRegisterPdfHtml(meta, rep, date);
      if (_.__lan) {
        const mode = out && out.__hbdOutput;
        if (mode === 'html') return { success: true, printable: true, html };
        if (mode === 'data') {
          const buf = await htmlToPdfBuffer(html);
          return fileOut(buf, `daily-register-${pool ? `${pool}-` : ''}${date}.pdf`, 'application/pdf');
        }
        return { success: false, error: 'Remote clients must pass an output mode' };
      }
      return await previewHtml(html, { landscape: false, title: `Daily Bar Register${pool ? ` (${pool.toUpperCase()})` : ''} — Print Preview` });
    } catch (e) { console.error('dailyRegister:print error:', e.message); return bad(e.message); }
  });

  ipcMain.handle('dailyRegister:exportPDF', async (event, date, opts, out) => {
    const deny = deniedFor('dailyRegister:exportPDF');
    if (deny) return deny;
    try {
      const { rep, meta, err, pool } = reportOrError(date, opts);
      if (err) return bad(err);
      const html = svc.buildRegisterPdfHtml(meta, rep, date);
      if (event.__lan) {
        const mode = out && out.__hbdOutput;
        if (mode === 'html') return { success: true, printable: true, html };
        if (mode === 'data') {
          const buf = await htmlToPdfBuffer(html);
          return fileOut(buf, `daily-register-${pool ? `${pool}-` : ''}${date}.pdf`, 'application/pdf');
        }
        return { success: false, error: 'Remote clients must pass an output mode' };
      }
      const win = BrowserWindow.fromWebContents(event.sender);
      return await savePdfWithDialog(win, html, {
        title: 'Export Daily Bar Register PDF',
        defaultName: `daily-register-${pool ? `${pool}-` : ''}${date}.pdf`,
        pdfOptions: { landscape: false },
      });
    } catch (e) { console.error('dailyRegister:exportPDF error:', e.message); return bad(e.message); }
  });

  ipcMain.handle('dailyRegister:exportXlsx', async (event, date, opts, out) => {
    const deny = deniedFor('dailyRegister:exportXlsx');
    if (deny) return deny;
    try {
      const { rep, meta, err, pool } = reportOrError(date, opts);
      if (err) return bad(err);
      const aoa = svc.buildRegisterXlsxAoa(meta, rep, date);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), `Register ${date}`);
      const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
      if (event.__lan) {
        const mode = out && out.__hbdOutput;
        if (mode === 'data') return fileOut(buf, `daily-register-${pool ? `${pool}-` : ''}${date}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        return { success: false, error: 'Remote clients must pass an output mode' };
      }
      const win = BrowserWindow.fromWebContents(event.sender);
      return await saveBufferWithDialog(win, buf, {
        title: 'Export Daily Bar Register Excel',
        defaultName: `daily-register-${pool ? `${pool}-` : ''}${date}.xlsx`,
        ext: 'xlsx',
        filterName: 'Excel Workbook',
      });
    } catch (e) { console.error('dailyRegister:exportXlsx error:', e.message); return bad(e.message); }
  });

  ipcMain.handle('dailyRegister:exportCsv', async (event, date, opts, out) => {
    const deny = deniedFor('dailyRegister:exportCsv');
    if (deny) return deny;
    try {
      const { rep, meta, err, pool } = reportOrError(date, opts);
      if (err) return bad(err);
      const csv = svc.buildRegisterCsv(meta, rep, date);
      if (event.__lan) {
        const mode = out && out.__hbdOutput;
        if (mode === 'data') return fileOut(Buffer.from(csv, 'utf8'), `daily-register-${pool ? `${pool}-` : ''}${date}.csv`, 'text/csv');
        return { success: false, error: 'Remote clients must pass an output mode' };
      }
      const win = BrowserWindow.fromWebContents(event.sender);
      return await saveBufferWithDialog(win, Buffer.from(csv, 'utf8'), {
        title: 'Export Daily Bar Register CSV',
        defaultName: `daily-register-${pool ? `${pool}-` : ''}${date}.csv`,
        ext: 'csv',
        filterName: 'CSV File',
      });
    } catch (e) { console.error('dailyRegister:exportCsv error:', e.message); return bad(e.message); }
  });
}

module.exports = { registerDailyRegisterHandlers };
