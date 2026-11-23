// electron/ipc/ledger.js
// Alt-register read surface — only the private summary. Returns {} when the
// register is not visible so the Advanced panel renders nothing.
const { ipcMain } = require('electron');
const { getDb } = require('../../database/db');
const { altVisible } = require('../utils/ledger');
const { deniedFor } = require('../utils/guard');

function registerLedgerHandlers() {
  // Private running totals for the Advanced panel — the only place the owner
  // can reconcile the physical cash that day-close never sees. Guarded by
  // visibility: when the register is hidden this answers like it doesn't
  // exist.
  ipcMain.handle('ledger:altSummary', () => {
    const deny = deniedFor('ledger:altSummary');
    if (deny) return deny;
    const db = getDb();
    try {
      if (!altVisible(db)) return {};
      const day = db.prepare(`
        SELECT COUNT(*) AS bill_count,
               COALESCE(SUM(grand_total), 0) AS total,
               COALESCE(SUM(CASE WHEN khata_status = 'pending' THEN grand_total
                 - COALESCE((SELECT SUM(p.amount) FROM payments p
                   WHERE p.bill_id = bills.id AND p.status = 'completed'), 0)
                 - COALESCE((SELECT SUM(r.grand_total) FROM sales_returns r
                   WHERE r.bill_id = bills.id), 0)
                 ELSE 0 END), 0) AS khata_pending,
               COALESCE(SUM(CASE WHEN khata_status IS NULL OR khata_status = 'collected' THEN grand_total ELSE 0 END), 0) AS cash_total
        FROM bills
        WHERE COALESCE(ledger, 0) = 1 AND date(paid_at) = date('now','localtime')
      `);
      day.step();
      const d = day.getAsObject();
      day.free();
      const open = db.prepare("SELECT COUNT(*) AS c FROM orders WHERE ledger = 1 AND status IN ('open','held','billed')");
      open.step();
      const openCount = Number(open.getAsObject().c) || 0;
      open.free();
      return {
        bill_count: d?.bill_count || 0,
        total: d?.total || 0,
        khata_pending: d?.khata_pending || 0,
        cash_total: d?.cash_total || 0,
        open_orders: openCount,
      };
    } catch (e) {
      return {};
    }
  });
}

module.exports = { registerLedgerHandlers };
