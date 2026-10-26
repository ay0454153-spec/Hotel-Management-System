// electron/utils/tpCommit.js — TP commit transaction body.
// Extracted from import:commitTP so the atomic create path is testable
// without Electron. Caller owns saveDb() after success.
// Creates: supplier (if requested) + inventory item (if create_new) +
// draft purchase + purchase_items — inside one BEGIN…COMMIT.
// NEVER touches stock: drafts only; stock moves at confirmPurchase.
const { norm, findDuplicatePurchase } = require('./tpPreview');

function oneRow(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  let row = null;
  if (stmt.step()) row = stmt.getAsObject();
  stmt.free();
  return row;
}

function allRows(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const out = [];
  while (stmt.step()) out.push(stmt.getAsObject());
  stmt.free();
  return out;
}

// payload: { purchases: [{...preview purchase, skip?, supplier_id,
//   create_supplier, created_by, lines:[{..., skip?, inventory_item_id,
//   create_new}]}] }
// Returns { created, duplicates, skipped } — throws on any failure (rolled back).
function commitTpPurchases(db, payload) {
  const created = [];
  const duplicates = [];
  const skipped = [];
  // Loaded once for name-normalized dedupe; appended as purchases are
  // created so a repeated TP inside the same file is also caught.
  const existingPurchases = allRows(db,
    `SELECT p.id, p.status, p.tp_number, p.tp_date, p.supplier_id, p.total_amount, p.notes,
            s.name AS supplier_name, s.scm_party_code AS supplier_scm
     FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id`);
  // Suppliers created during this commit, keyed by normalized name — a
  // second TP from the same new supplier reuses the row instead of
  // inserting a duplicate supplier.
  const createdSuppliers = new Map();
  db.run('BEGIN');
  try {
    for (const p of payload.purchases || []) {
      if (p.skip) {
        skipped.push({ auto_tp_no: p.auto_tp_no || '', party_name: p.party_name || '', reason: 'user' });
        continue;
      }
      let supplierId = p.supplier_id || p.supplier_match?.id || null;
      // Reuse a supplier created earlier in this same commit.
      if (!supplierId && p.party_name && createdSuppliers.has(norm(p.party_name))) {
        supplierId = createdSuppliers.get(norm(p.party_name));
      }
      // create supplier if requested
      if (!supplierId && p.create_supplier && p.party_name) {
        db.run(
          'INSERT INTO suppliers (name, scm_party_code, district) VALUES (?, ?, ?)',
          [p.party_name, p.scm_party_code || null, p.district || null]
        );
        supplierId = oneRow(db, 'SELECT last_insert_rowid() as id').id;
        createdSuppliers.set(norm(p.party_name), supplierId);
      }
      // Backfill SCM party code onto an existing supplier that lacks one —
      // the TP is authoritative. Conditional UPDATE never overwrites.
      if (supplierId && p.scm_party_code) {
        db.run(
          "UPDATE suppliers SET scm_party_code=? WHERE id=? AND (scm_party_code IS NULL OR scm_party_code='')",
          [p.scm_party_code, supplierId]
        );
      }

      const activeLines = (p.lines || []).filter((l) => !l.skip);
      // A non-skipped line with a non-positive quantity can never become a
      // confirmable purchase line — reject the commit rather than create a
      // stuck draft. The UI gates these rows to skip-only; the backend is
      // authoritative and does not rely on renderer cleanup.
      for (const l of activeLines) {
        const q = Number(l.quantity);
        if (!Number.isFinite(q) || q <= 0) {
          throw new Error(`TP ${p.auto_tp_no || ''}: line "${l.item_name || '?'}" has invalid quantity (${l.quantity}) — skip the row or correct the source data`);
        }
      }
      const total = activeLines.reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.rate) || Number(l.mrp) || 0), 0);

      // Duplicate protection — same TP number + TP date + supplier identity
      // (id OR normalized name OR scm code) already imported. Never relies
      // on TP number alone; no-TP rows fall back to a fingerprint.
      const tpNo = (p.auto_tp_no || '').trim();
      const existing = findDuplicatePurchase(existingPurchases, {
        tpNo,
        tpDate: p.tp_date || '',
        partyName: p.party_name || '',
        scmPartyCode: p.scm_party_code || '',
        supplierId,
        total,
      });
      if (existing) {
        duplicates.push({
          auto_tp_no: tpNo, tp_date: p.tp_date || '', party_name: p.party_name || '',
          existing_purchase_id: existing.id, existing_status: existing.status,
        });
        continue; // do NOT create another draft
      }

      db.run(
        `INSERT INTO purchases (supplier_id, invoice_number, tp_number, tp_date, invoice_date, due_date,
           subtotal, tax_amount, total_amount, status, notes, created_by,
           manual_tp_no, received_date, inward_no, inward_date, paid_amount, discount_amount, tcs_percent, extra_charges,
           transporter_name, transporter_address, transporter_route, vehicle_no, driver_name, driver_mobile, driver_license, transporter_city)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          supplierId, p.auto_tp_no || '', p.auto_tp_no || '', p.tp_date || '', p.tp_date || '', '',
          total, 0, total, `TP import ${p.auto_tp_no || ''}`, p.created_by || null,
          p.manual_tp_no || null, p.received_date || null, null, null,
          p.transporter_name || null, p.transporter_address || null, p.transporter_route || null,
          p.vehicle_no || null, p.driver_name || null, p.driver_mobile || null,
          p.driver_license || null, p.transporter_city || null,
        ]
      );
      const purchaseId = oneRow(db, 'SELECT last_insert_rowid() as id').id;
      existingPurchases.push({
        id: purchaseId, status: 'draft', tp_number: p.auto_tp_no || '',
        tp_date: p.tp_date || '', supplier_id: supplierId, total_amount: total,
        notes: `TP import ${p.auto_tp_no || ''}`,
        supplier_name: p.party_name || null, supplier_scm: p.scm_party_code || null,
      });

      for (const l of activeLines) {
        // Resolution precedence — backend-authoritative:
        //   1. create_new → ALWAYS create a new item. Stale preview
        //      match / inventory_item_id can never override the
        //      operator's explicit create decision.
        //   2. explicit inventory_item_id (operator-picked match)
        //   3. preview match (operator accepted the suggested match)
        let itemId = null;
        if (l.create_new) {
          if (!String(l.item_name || '').trim()) {
            throw new Error(`TP ${p.auto_tp_no || ''}: cannot create a new item without a name`);
          }
          db.run(
            `INSERT INTO inventory_items (name, category, unit, is_liquor, bottle_size_ml, case_size, mrp, abv_percent, scm_item_code)
             VALUES (?, 'Liquor', 'bottles', 1, ?, ?, ?, ?, ?)`,
            [l.item_name, l.bottle_size_ml || null, l.case_size || null, l.mrp || null, l.abv_percent || null, l.scm_item_code || null]
          );
          itemId = oneRow(db, 'SELECT last_insert_rowid() as id').id;
        } else {
          itemId = l.inventory_item_id || l.match?.id || null;
        }
        // TP stock is excise liquor by definition — a matched item that
        // isn't liquor-flagged would move stock the excise dataset never
        // sees (it filters is_liquor=1). Flag it, never unset.
        if (itemId) {
          db.run(
            'UPDATE inventory_items SET is_liquor=1 WHERE id=? AND (is_liquor IS NULL OR is_liquor=0)',
            [itemId]
          );
        }
        // Backfill SCM item code onto the matched/operator-picked item —
        // conditional UPDATE never overwrites an existing code.
        if (itemId && l.scm_item_code) {
          db.run(
            "UPDATE inventory_items SET scm_item_code=? WHERE id=? AND (scm_item_code IS NULL OR scm_item_code='')",
            [l.scm_item_code, itemId]
          );
          // Keep the portal's verbatim brand/size label for SCM file exports.
          try {
            db.run(
              `INSERT INTO scm_code_map (code, brand, size_label, size_ml, updated_at)
               VALUES (?, ?, ?, ?, datetime('now','localtime'))
               ON CONFLICT(code) DO UPDATE SET brand=excluded.brand, size_label=excluded.size_label, size_ml=excluded.size_ml, updated_at=excluded.updated_at`,
              [String(l.scm_item_code).trim(), l.item_name || '', l.size || '', l.bottle_size_ml || null]
            );
          } catch (e) { /* scm_code_map absent on pre-v33 DBs */ }
        }
        db.run(
          `INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount,
             tp_no, qty_cases, case_size, batch_no, mfg_month, mrp)
           VALUES (?, ?, ?, ?, COALESCE((SELECT unit FROM inventory_items WHERE id=?), 'bottles'), ?, 0, ?, ?, ?, (SELECT case_size FROM inventory_items WHERE id=?), ?, ?, ?)`,
          [
            purchaseId, itemId, l.item_name, Number(l.quantity) || 0,
            itemId, // unit COALESCE subquery id
            Number(l.rate) || Number(l.mrp) || 0,
            (Number(l.quantity) || 0) * (Number(l.rate) || Number(l.mrp) || 0),
            l.tp_no || p.auto_tp_no || null, l.qty_cases || null,
            itemId, // case_size subquery id
            l.batch_no || null, l.mfg_month || null, l.mrp || null,
          ]
        );
      }
      created.push({ purchase_id: purchaseId, auto_tp_no: p.auto_tp_no, lines: activeLines.length });
    }
    db.run('COMMIT');
  } catch (e) {
    db.run('ROLLBACK');
    throw e;
  }
  return { created, duplicates, skipped };
}

module.exports = { commitTpPurchases };
