/**
 * Lodging link IPC — charge-to-room over the Lodging PC's ?pos= LAN lane.
 *
 * Design (PRD §10 adapted for two apps on one LAN — same-transaction is
 * impossible across processes): post FIRST, settle SECOND.
 *   1. lodging:postPosCharge is idempotent on key 'bills:<id>' — a retry is
 *      free and a double post impossible.
 *   2. Only after 'posted'/'already_posted' does the bill settle locally as
 *      payments.method='room' + reference='lodging:bills:<id>'.
 * A LAN failure leaves the bill OPEN (cashier picks another tender — the
 * guest can never be charged to a room AND take cash for the same bill).
 * The LodgingPC-side posting stays visible in lodging's posting queue for
 * manual reconciliation, and getPostingStatus exposes it to a postings tile.
 */
const { ipcMain } = require('electron');
const { getDb, flushDbNow } = require('../../database/db');
const { deniedFor } = require('../utils/guard');
const { getActor } = require('../utils/session');
const { writeAudit } = require('../utils/audit');
const { emitChanged } = require('../utils/events');
const LodgingLink = require('../lodging-link');

const one = (db, sql, args = []) => {
  const s = db.prepare(sql); s.bind(args);
  const row = s.step() ? s.getAsObject() : null; s.free();
  return row;
};
const all = (db, sql, args = []) => {
  const s = db.prepare(sql); s.bind(args);
  const rows = []; while (s.step()) rows.push(s.getAsObject()); s.free();
  return rows;
};

/** lodg error → repo-standard denial shape */
const fail = (e) => ({ success: false, code: e.code || 'DB_ERROR', error: e.message });

function registerLodgingHandlers() {
  // ---------- link management ----------
  ipcMain.handle('lodgingLink:status', () => LodgingLink.status());

  ipcMain.handle('lodgingLink:set', (_, url) => {
    const deny = deniedFor('lodgingLink:set');
    if (deny) return deny;
    try {
      const u = new URL(String(url || '').trim());
      if (!/^https?:$/.test(u.protocol) || !u.host || !u.searchParams.get('pos')) {
        return { success: false, code: 'BAD_LINK', error: 'That is not a lodging POS link — copy the whole "Restaurant POS link" from the lodging PC Settings → Hardware.' };
      }
      const db = getDb();
      db.run('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, datetime(\'now\',\'localtime\'))',
        ['lodging_link', u.toString()]);
      flushDbNow();
      const actor = getActor();
      writeAudit(db, { actorId: actor?.id, actorName: actor?.name, action: 'lodging.link_set', entityType: 'setting', entityId: 'lodging_link', detail: u.host });
      return { success: true, linked: true, host: `${u.protocol}//${u.host}` };
    } catch (e) { return { success: false, code: 'BAD_LINK', error: 'Could not read that URL — copy it exactly as shown on the lodging PC.' }; }
  });

  ipcMain.handle('lodgingLink:clear', () => {
    const deny = deniedFor('lodgingLink:clear');
    if (deny) return deny;
    const db = getDb();
    db.run('DELETE FROM settings WHERE key = ?', ['lodging_link']);
    flushDbNow();
    const actor = getActor();
    writeAudit(db, { actorId: actor?.id, actorName: actor?.name, action: 'lodging.link_cleared', entityType: 'setting', entityId: 'lodging_link' });
    return { success: true };
  });

  // ---------- charge-to-room ----------
  ipcMain.handle('lodging:chargeableStays', async (_, query = '') => {
    const deny = deniedFor('lodging:chargeableStays');
    if (deny) return deny;
    try {
      const stays = await LodgingLink.call('lodging:listChargeableStays', [String(query || '')]);
      return { success: true, stays: Array.isArray(stays) ? stays : [] };
    } catch (e) { return fail(e); }
  });

  /** posting queue mirror — status page / reconciliation tile */
  ipcMain.handle('lodging:listPostings', async () => {
    const deny = deniedFor('lodging:listPostings');
    if (deny) return deny;
    try {
      const rows = await LodgingLink.call('lodging:listPostings', []);
      return { success: true, postings: Array.isArray(rows) ? rows : [] };
    } catch (e) { return fail(e); }
  });

  ipcMain.handle('lodging:postingStatus', async (_, posBillId) => {
    const deny = deniedFor('lodging:postingStatus');
    if (deny) return deny;
    try {
      const row = await LodgingLink.call('lodging:getPostingStatus', [String(posBillId)]);
      return { success: true, posting: row || null };
    } catch (e) { return fail(e); }
  });

  /**
   * The atomic charge. postPosCharge first (idempotent), local settle second.
   * Whole-bill only (like khata): bills with partial payments are refused —
   * charge the rest via another tender.
   */
  ipcMain.handle('lodging:chargeBillToRoom', async (_, { billId, stayId, guestConfirmed = false } = {}) => {
    const deny = deniedFor('lodging:chargeBillToRoom');
    if (deny) return deny;
    const db = getDb();
    try {
      const bill = one(db, 'SELECT * FROM bills WHERE id = ?', [billId]);
      if (!bill) return { success: false, code: 'BILL_NOT_FOUND', error: 'Bill not found.' };
      if (bill.is_voided) return { success: false, code: 'BILL_VOIDED', error: 'Bill is voided.' };
      if (bill.paid_at) return { success: false, code: 'BILL_ALREADY_PAID', error: 'Bill is already settled.' };
      const paidRow = one(db, `SELECT COUNT(*) AS n FROM payments WHERE bill_id = ? AND status = 'completed'`, [billId]);
      if ((paidRow?.n || 0) > 0) {
        return { success: false, code: 'PARTIAL_NOT_SUPPORTED', error: 'This bill already has payments — charge the remaining amount via another tender.' };
      }
      if (!Number.isFinite(+stayId)) return { success: false, code: 'BAD_STAY', error: 'Pick a room/stay first.' };

      const posBillId = `bills:${bill.id}`;
      const items = all(db, 'SELECT * FROM bill_items WHERE bill_id = ?', [billId]);
      const totalPaise = Math.round(Number(bill.grand_total) * 100);
      const taxPaise = Math.round((Number(bill.gst_amount) + Number(bill.food_gst_amount) + Number(bill.liquor_excise_amount)) * 100);
      const snapshot = {
        billId: posBillId,
        billNo: bill.bill_number || `#${bill.id}`,
        outlet: 'Restaurant',
        billAt: bill.billed_at || bill.paid_at || undefined,
        // subtotal derived so subtotal+tax always reconciles to the total
        // (the lodging side rejects a >2-paise drift — see PRD §10.4)
        subtotalPaise: totalPaise - taxPaise,
        taxPaise,
        totalPaise,
        items: items.map((i) => ({
          name: i.item_name_snapshot, qty: Number(i.quantity),
          ratePaise: Math.round(Number(i.unit_price) * 100),
        })),
        stayId: +stayId,
        guestConfirmed: !!guestConfirmed,
      };

      // 1 — post to the folio (idempotent: same billId can never post twice)
      const post = await LodgingLink.call('lodging:postPosCharge', [snapshot]);
      if (!['posted', 'already_posted'].includes(post?.status)) {
        return { success: false, code: 'POST_NOT_CONFIRMED', error: `Lodging kept the charge ${post?.status || 'unconfirmed'} — the bill was NOT settled; check the lodging posting queue.` };
      }

      // 2 — settle locally as method='room' (money sits on the folio, not the drawer)
      const { BillingTransactionService } = require('../../services/commercial/BillingTransactionService');
      const billingTx = new BillingTransactionService(db);
      const actor = getActor();
      const result = billingTx.completePayment({
        billId,
        paymentMethod: 'room',
        paymentReference: `lodging:${posBillId}`,
        collectedBy: actor?.id ?? null,
      });

      flushDbNow();
      emitChanged('tables-changed');
      emitChanged('service-changed', { scope: 'bills' });
      writeAudit(db, {
        actorId: actor?.id, actorName: actor?.name,
        action: 'lodging.charge_to_room', entityType: 'bill', entityId: billId,
        entityLabel: bill.bill_number || `#${billId}`,
        detail: `stay ${stayId} · posting ${post.posting?.id ?? 'existing'}`,
        amount: bill.grand_total,
      });
      return { success: true, ...result, posting: post.posting || null };
    } catch (e) {
      return fail(e);
    }
  });
}

module.exports = { registerLodgingHandlers };
