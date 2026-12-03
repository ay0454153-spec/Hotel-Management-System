// electron/ipc/purchases.js
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');
const { PurchaseService } = require('../../services/commercial/PurchaseService');
const { insertExpense, payExpenseRow } = require('./expenses');
const { emitChanged } = require('../utils/events');
const { writeAudit } = require('../utils/audit');
const { getActor } = require('../utils/session');
const { deniedFor, permGate } = require('../utils/guard');

function hasExciseExemptCol(db) {
  const cols = db.exec('PRAGMA table_info(purchases)');
  return !!(cols[0] && cols[0].values.some(r => r[1] === 'excise_exempt'));
}

function hasColumnCheck(db, table, column) {
  const cols = db.exec(`PRAGMA table_info(${table})`);
  return !!(cols[0] && cols[0].values.some(r => r[1] === column));
}

function oneRow(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const row = stmt.step() ? stmt.getAsObject() : null;
  stmt.free();
  return row;
}

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const PAY_METHODS = ['cash', 'upi', 'card', 'bank'];

// THE pay point for purchase bills — confirmed/paid bills only. Money-out
// always lands as a paid expense row (the single money-out ledger) linked
// via expenses.purchase_id; the purchase tracks paid_amount + status.
//
// Kitchen-buy bills already carry a PENDING linked expense (created
// atomically with the stock-in) — paying one routes through payExpenseRow
// on that row instead of minting a duplicate.
//
// Partial payments are allowed against confirmed bills: each creates its
// own expense row and paid_amount accumulates; status flips to 'paid' when
// the running total covers the bill. Caller: purchases:recordPayment and
// the legacy purchases:updateStatus('paid') shim.
function recordPurchasePayment(db, purchaseId, data = {}) {
  const supCols = hasColumnCheck(db, 'suppliers', 'bank_account');
  const p = oneRow(db, `SELECT p.*, s.name AS supplier_name,
      ${supCols ? 's.bank_account AS sup_bank, s.ifsc AS sup_ifsc, s.upi_id AS sup_upi' : `'' AS sup_bank, '' AS sup_ifsc, '' AS sup_upi`}
    FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ?`, [purchaseId]);
  if (!p) throw new Error('Purchase not found');
  if (p.status !== 'confirmed' && p.status !== 'paid') {
    throw new Error(`Cannot pay a '${p.status}' purchase — confirm the bill first`);
  }
  const total = Number(p.total_amount) || 0;
  const already = Number(p.paid_amount) || 0;
  const balance = round2(total - already);
  const amount = data.amount != null && data.amount !== '' ? round2(data.amount) : balance;
  if (!(amount > 0)) throw new Error('Payment amount must be greater than 0');
  if (amount - balance > 0.005) throw new Error(`Payment exceeds balance — ${balance.toFixed(2)} due`);
  const method = PAY_METHODS.includes(data.payment_method) ? data.payment_method : 'bank';
  const paidDate = String(data.paid_date || '').slice(0, 10) || new Date().toLocaleDateString('en-CA');

  // Pending linked expense (kitchen buy path): it IS the payable for this
  // bill — pay that row, which settles the purchase through payExpenseRow.
  const pending = hasColumnCheck(db, 'expenses', 'purchase_id')
    ? oneRow(db, `SELECT id, amount FROM expenses WHERE purchase_id = ? AND status = 'pending' ORDER BY id LIMIT 1`, [purchaseId])
    : null;
  if (pending) {
    if (Math.abs(amount - round2(pending.amount)) > 0.005) {
      throw new Error(`This bill's payable is ${round2(pending.amount).toFixed(2)} — pay it in full from Expenses or here`);
    }
    db.run('BEGIN IMMEDIATE');
    try {
      payExpenseRow(db, pending.id, {
        payment_method: method, paid_date: paidDate,
        bank_account: data.bank_account ?? p.sup_bank, ifsc: data.ifsc ?? p.sup_ifsc,
        upi_id: data.upi_id ?? p.sup_upi, txn_ref: data.txn_ref,
      });
      db.run('COMMIT');
    } catch (e) { try { db.run('ROLLBACK') } catch (_) {} throw e; }
    return { success: true, expense_id: pending.id, paid_amount: total, status: 'paid', reused_pending: true };
  }

  // Fresh payment — mint the money-out row and move paid_amount atomically.
  // Category is find-or-created: v100 seeds it, but a divergent-lineage DB
  // that never saw v100 still gets a labelled bucket instead of NULL.
  let catId = oneRow(db, `SELECT id FROM expense_categories WHERE lower(name) = 'supplier payment'`)?.id
    || oneRow(db, `SELECT id FROM expense_categories WHERE grp = 'finance' ORDER BY sort_order LIMIT 1`)?.id
    || null;
  if (catId == null && hasColumnCheck(db, 'expense_categories', 'name')) {
    try {
      db.run(`INSERT INTO expense_categories (name, grp, sort_order)
        SELECT 'Supplier Payment', 'finance', COALESCE((SELECT MAX(sort_order) FROM expense_categories), 0) + 1`, []);
      catId = db.exec('SELECT last_insert_rowid() AS id')[0].values[0][0];
    } catch (_) { catId = null; }
  }
  const newPaid = round2(already + amount);
  const covered = newPaid + 0.005 >= total;
  const pdCol = hasColumnCheck(db, 'purchases', 'paid_date');
  const pmCol = hasColumnCheck(db, 'purchases', 'payment_method');
  const inv = String(p.invoice_number || '').trim() || `PO-${String(purchaseId).padStart(4, '0')}`;

  db.run('BEGIN IMMEDIATE');
  try {
    const { id: eid, expenseNumber } = insertExpense(db, {
      expense_date: paidDate,
      category_id: catId,
      payee: String(p.supplier_name || '').trim() || 'Supplier',
      supplier_id: p.supplier_id || null,
      staff_id: null,
      amount,
      payment_method: method,
      status: 'paid',
      paid_date: paidDate,
      bill_ref: inv,
      notes: String(data.notes || '').trim() || `Payment — ${inv}`,
      purchase_id: purchaseId,
      created_by: data.created_by || null,
      bank_account: data.bank_account ?? p.sup_bank,
      ifsc: data.ifsc ?? p.sup_ifsc,
      upi_id: data.upi_id ?? p.sup_upi,
      txn_ref: data.txn_ref,
    });
    const stmt = db.prepare(`UPDATE purchases SET paid_amount = ?, status = ?
      ${pdCol ? ', paid_date = ?' : ''}${pmCol ? ', payment_method = ?' : ''} WHERE id = ?`);
    stmt.run([newPaid, covered ? 'paid' : p.status,
      ...(pdCol ? [paidDate] : []), ...(pmCol ? [method] : []), purchaseId]);
    stmt.free();
    db.run('COMMIT');
    return { success: true, expense_id: eid, expense_number: expenseNumber, paid_amount: newPaid, status: covered ? 'paid' : p.status };
  } catch (e) { try { db.run('ROLLBACK') } catch (_) {} throw e; }
}

// Owner-only visibility mode (settings.hide_non_tp). When on, direct /
// excise-exempt purchases are invisible to operational read paths. Purely
// presentational — no data is touched and excise reporting is unaffected.
function nonTpHidden(db) {
  try {
    const stmt = db.prepare("SELECT value FROM settings WHERE key='hide_non_tp'");
    let v = null;
    if (stmt.step()) v = stmt.getAsObject().value;
    stmt.free();
    return v === 'true';
  } catch (_) { return false; }
}

function registerPurchasesHandlers() {
  // Suppliers
  ipcMain.handle('purchases:getSuppliers', () => {
    const db = getDb();
    const stmt = db.prepare('SELECT * FROM suppliers ORDER BY name');
    const suppliers = [];
    while (stmt.step()) {
      suppliers.push(stmt.getAsObject());
    }
    stmt.free();
    return suppliers;
  });

  // Supplier columns present on every v92+ DB but absent on divergent-
  // lineage restores — build the write dynamically so CRUD never crashes
  // on a foreign-stamped DB, only the missing field is dropped.
  const SUPPLIER_COLS = [
    ['name', d => d.name],
    ['phone', d => d.phone || ''],
    ['email', d => d.email || ''],
    ['address', d => d.address || ''],
    ['gstin', d => d.gstin || ''],
    ['scm_party_code', d => d.scm_party_code || null],
    ['district', d => d.district || null],
    ['bank_account', d => d.bank_account || ''],
    ['ifsc', d => (d.ifsc || '').toUpperCase()],
    ['upi_id', d => d.upi_id || ''],
    // tp/ntp/both — anything outside the enum falls back to 'both' so a
    // mistyped client never hides a vendor everywhere.
    ['channel', d => ['tp', 'ntp'].includes(d.channel) ? d.channel : 'both'],
  ];

  ipcMain.handle('purchases:addSupplier', (_, data) => {
    const deny = deniedFor('purchases:addSupplier');
    if (deny) return deny;
    const db = getDb();
    try {
      const cols = SUPPLIER_COLS.filter(([c]) => c === 'name' || hasColumnCheck(db, 'suppliers', c));
      const stmt = db.prepare(
        `INSERT INTO suppliers (${cols.map(([c]) => c).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`
      );
      stmt.run(cols.map(([, v]) => v(data)));
      const id = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
      stmt.free();
      saveDb();
      return { success: true, id };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('purchases:updateSupplier', (_, id, data) => {
    const deny = deniedFor('purchases:updateSupplier');
    if (deny) return deny;
    const db = getDb();
    try {
      const cols = SUPPLIER_COLS.filter(([c]) => c === 'name' || hasColumnCheck(db, 'suppliers', c));
      const stmt = db.prepare(
        `UPDATE suppliers SET ${cols.map(([c]) => `${c}=?`).join(', ')} WHERE id=?`
      );
      stmt.run([...cols.map(([, v]) => v(data)), id]);
      stmt.free();
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Supplier scope flags — { [supplier_id]: { kitchen, bar, signal } }.
  // A vendor carries a kitchen signal when a non-liquor item pins it or a
  // non-cancelled bill is kitchen (kitchen item line, KB- invoice, or
  // 'Kitchen …' notes — the markers Daily Buy and Kitchen Order stamp).
  // Bar = liquor pin or a non-kitchen bill. `signal` = any pin or bill at
  // all; pickers keep no-signal vendors visible in both scopes. Kept on its
  // own open channel (like getSuppliers) — scope pickers must not depend on
  // purchases:getAll, which is screen-perm gated and degrades silently.
  ipcMain.handle('purchases:supplierScopes', () => {
    const deny = deniedFor('purchases:supplierScopes');
    if (deny) return deny;
    const db = getDb();
    const scopes = {};
    const mark = (sid, key) => {
      sid = Number(sid);
      if (!sid) return;
      const s = (scopes[sid] ||= { kitchen: false, bar: false, signal: false });
      s.signal = true;
      if (key === 'kitchen') s.kitchen = true; else s.bar = true;
    };
    const pinStmt = db.prepare(`
      SELECT preferred_supplier_id AS sid,
        MAX(COALESCE(is_liquor, 0) = 1) AS pin_bar,
        MAX(COALESCE(is_liquor, 0) = 0) AS pin_kit
      FROM inventory_items
      WHERE preferred_supplier_id IS NOT NULL AND preferred_supplier_id != ''
      GROUP BY preferred_supplier_id
    `);
    while (pinStmt.step()) {
      const r = pinStmt.getAsObject();
      if (r.pin_kit) mark(r.sid, 'kitchen');
      if (r.pin_bar) mark(r.sid, 'bar');
    }
    pinStmt.free();
    const purStmt = db.prepare(`
      SELECT p.supplier_id AS sid, p.invoice_number, p.notes,
        EXISTS(SELECT 1 FROM purchase_items pi
          JOIN inventory_items ii ON ii.id = pi.inventory_item_id
          WHERE pi.purchase_id = p.id AND COALESCE(ii.is_liquor,0) = 0) AS has_kitchen
      FROM purchases p
      WHERE p.status != 'cancelled' AND p.supplier_id IS NOT NULL
    `);
    while (purStmt.step()) {
      const r = purStmt.getAsObject();
      const kit = r.has_kitchen || String(r.invoice_number || '').startsWith('KB-')
        || /^kitchen/i.test(String(r.notes || ''));
      mark(r.sid, kit ? 'kitchen' : 'bar');
    }
    purStmt.free();
    return scopes;
  });

  // Purchases — optional [startDate, endDate] scopes to invoice_date
  // (created_at fallback); no args = full list (register/history callers).
  ipcMain.handle('purchases:getAll', (_, startDate = null, endDate = null) => {
    const deny = deniedFor('purchases:getAll');
    if (deny) return deny;
    const db = getDb();
    const hideNtp = nonTpHidden(db) && hasExciseExemptCol(db);
    const where = [
      hideNtp ? 'COALESCE(p.excise_exempt,0)=0' : null,
      startDate && endDate ? "date(COALESCE(p.invoice_date, p.created_at)) BETWEEN ? AND ?" : null,
    ].filter(Boolean);
    const stmt = db.prepare(`
      SELECT p.*, s.name as supplier_name,
        (SELECT COUNT(*) FROM purchase_items pi WHERE pi.purchase_id = p.id) as item_count,
        EXISTS(SELECT 1 FROM purchase_items pi
          JOIN inventory_items ii ON ii.id = pi.inventory_item_id
          WHERE pi.purchase_id = p.id AND COALESCE(ii.is_liquor,0) = 0) as has_kitchen,
        EXISTS(SELECT 1 FROM purchase_items pi
          JOIN inventory_items ii ON ii.id = pi.inventory_item_id
          WHERE pi.purchase_id = p.id AND COALESCE(ii.is_liquor,0) = 1) as has_liquor
      FROM purchases p
      LEFT JOIN suppliers s ON p.supplier_id=s.id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY p.created_at DESC
    `);
    if (startDate && endDate) stmt.bind([startDate, endDate]);
    const purchases = [];
    while (stmt.step()) {
      purchases.push(stmt.getAsObject());
    }
    stmt.free();
    return purchases;
  });

  // Last purchase rate per inventory item — informational display only
  // (Phase B §8.5). Latest non-cancelled purchase line wins; no averaging,
  // no valuation. Returns { [inventory_item_id]: { rate, date, supplier_id } }.
  ipcMain.handle('purchases:lastRates', () => {
    const deny = deniedFor('purchases:lastRates');
    if (deny) return deny;
    const db = getDb();
    const stmt = db.prepare(`
      SELECT pi.inventory_item_id, pi.rate, p.invoice_date, p.supplier_id
      FROM purchase_items pi
      JOIN purchases p ON p.id = pi.purchase_id
      WHERE pi.inventory_item_id IS NOT NULL AND p.status != 'cancelled'
      ${nonTpHidden(db) && hasExciseExemptCol(db) ? "AND COALESCE(p.excise_exempt,0)=0" : ''}
      ORDER BY p.invoice_date DESC, p.id DESC, pi.id DESC
    `);
    const rates = {};
    while (stmt.step()) {
      const r = stmt.getAsObject();
      if (rates[r.inventory_item_id] === undefined) {
        rates[r.inventory_item_id] = { rate: r.rate, date: r.invoice_date, supplier_id: r.supplier_id };
      }
    }
    stmt.free();
    return rates;
  });

  // Bottles-equivalent sold since the brand's last confirmed/paid purchase.
  // Used by Load Godown to suggest order qty — a peg sale counts its pour ml,
  // a bottle sale counts the full bottle size. Never-purchased items get
  // all-time sales. Returns { [inventory_item_id]: { bottles, lastBuy } }.
  ipcMain.handle('purchases:soldSince', () => {
    const deny = deniedFor('purchases:soldSince');
    if (deny) return deny;
    const db = getDb();
    const stmt = db.prepare(`
      SELECT ii.id AS iid, ii.bottle_size_ml AS bsm,
        (SELECT MAX(p.invoice_date)
           FROM purchases p
           JOIN purchase_items pi2 ON pi2.purchase_id = p.id
           WHERE pi2.inventory_item_id = ii.id
             AND p.status IN ('confirmed','paid')) AS lastBuy,
        COALESCE((
          SELECT SUM(oi.quantity * COALESCE(NULLIF(mi.peg_size_ml,0), ii.bottle_size_ml))
            FROM order_items oi
            JOIN orders o ON o.id = oi.order_id AND o.status = 'paid'
            JOIN menu_items mi ON mi.id = oi.menu_item_id
            WHERE mi.inventory_item_id = ii.id
        ),0) AS soldMlAll,
        COALESCE((
          SELECT SUM(oi.quantity * COALESCE(NULLIF(mi.peg_size_ml,0), ii.bottle_size_ml))
            FROM order_items oi
            JOIN orders o ON o.id = oi.order_id AND o.status = 'paid'
            JOIN menu_items mi ON mi.id = oi.menu_item_id
            WHERE mi.inventory_item_id = ii.id
              AND date(o.updated_at) > (
                SELECT MAX(p.invoice_date)
                  FROM purchases p
                  JOIN purchase_items pi2 ON pi2.purchase_id = p.id
                  WHERE pi2.inventory_item_id = ii.id
                    AND p.status IN ('confirmed','paid'))
        ),0) AS soldMlSince
      FROM inventory_items ii
      WHERE ii.is_liquor = 1
    `);
    const out = {};
    while (stmt.step()) {
      const r = stmt.getAsObject();
      const bsm = Number(r.bsm) || 0;
      const ml = r.lastBuy ? Number(r.soldMlSince) : Number(r.soldMlAll);
      out[r.iid] = { bottles: bsm > 0 ? Math.round((ml / bsm) * 10) / 10 : 0, lastBuy: r.lastBuy || null };
    }
    stmt.free();
    return out;
  });

  // Repeat-order memory: lines from the supplier's most recent non-cancelled
  // purchase (drafts count — they ARE the last order intent). Load Godown
  // pre-selects exactly these brands on the next pass.
  // Returns { purchase_id, date, items: { [inventory_item_id]: { qty, rate } } }.
  ipcMain.handle('purchases:lastOrderItems', (_, supplierId) => {
    const deny = deniedFor('purchases:lastOrderItems');
    if (deny) return deny;
    const db = getDb();
    const sid = Number(supplierId);
    if (!sid) return { purchase_id: null, date: null, items: {} };
    const ps = db.prepare(
      `SELECT id, invoice_date FROM purchases
        WHERE supplier_id = ? AND status != 'cancelled'
        ORDER BY id DESC LIMIT 1`);
    ps.bind([sid]);
    let pid = null, pdate = null;
    if (ps.step()) { const r = ps.getAsObject(); pid = r.id; pdate = r.invoice_date; }
    ps.free();
    const items = {};
    if (pid) {
      const stmt = db.prepare(
        `SELECT inventory_item_id, COALESCE(NULLIF(ordered_qty,0), quantity) AS qty, rate
           FROM purchase_items
          WHERE purchase_id = ? AND inventory_item_id IS NOT NULL`);
      stmt.bind([pid]);
      while (stmt.step()) {
        const r = stmt.getAsObject();
        items[r.inventory_item_id] = { qty: Number(r.qty) || 0, rate: Number(r.rate) || 0 };
      }
      stmt.free();
    }
    return { purchase_id: pid, date: pdate, items };
  });

  ipcMain.handle('purchases:getById', (_, id) => {
    const deny = deniedFor('purchases:getById');
    if (deny) return deny;
    const db = getDb();
    const phoneSel = hasColumnCheck(db, 'suppliers', 'phone')
      ? 's.phone' : "''";
    const purchaseStmt = db.prepare(`
      SELECT p.*, s.name as supplier_name, ${phoneSel} as supplier_phone, s.gstin as supplier_gstin
      FROM purchases p LEFT JOIN suppliers s ON p.supplier_id=s.id WHERE p.id=?
    `);
    purchaseStmt.bind([id]);
    purchaseStmt.step();
    const purchase = purchaseStmt.getAsObject();
    purchaseStmt.free();
    if (!purchase || !purchase.id) return null;
    // Hidden mode: exempt purchases behave as not-found for read paths.
    if (nonTpHidden(db) && Number(purchase.excise_exempt) === 1) return null;
    const itemsStmt = db.prepare(`
      SELECT pi.*,
             i.is_liquor, i.category AS inv_category, i.bottle_size_ml,
             i.case_size AS item_case_size, i.conversion_qty AS item_conversion_qty,
             i.scm_item_code AS inv_scm_item_code
      FROM purchase_items pi
      LEFT JOIN inventory_items i ON i.id = pi.inventory_item_id
      WHERE pi.purchase_id=?`);
    itemsStmt.bind([id]);
    const items = [];
    while (itemsStmt.step()) {
      items.push(itemsStmt.getAsObject());
    }
    itemsStmt.free();
    purchase.items = items;
    return purchase;
  });

  ipcMain.handle('purchases:create', (_, data) => {
    const deny = deniedFor('purchases:create');
    if (deny) return deny;
    const db = getDb();
    const purchaseService = new PurchaseService(db);
    const {
      supplier_id,
      invoice_number,
      tp_number,
      tp_date,
      invoice_date,
      due_date,
      items,
      notes,
      status,
      created_by,
      manual_tp_no,
      received_date,
      inward_no,
      inward_date,
      paid_amount,
      discount_amount,
      tcs_percent,
      extra_charges,
      round_off,
      transporter_name,
      transporter_address,
      transporter_route,
      vehicle_no,
      driver_name,
      driver_mobile,
      driver_license,
      transporter_city,
    } = data;
    let purchaseId = null;
    try {
      const subtotal = items.reduce((s, i) => s + (i.total_amount || 0), 0);
      const tax_amount = items.reduce((s, i) => s + (i.quantity * i.rate * (i.tax_percent || 0) / 100), 0);
      // Charges-aware payable — the paper bill's real total. Discount
      // deducts; TCS (on the line subtotal), extra charges and round-off
      // add. Dues/balance/history all read total_amount, so they must see
      // this number, not the charge-free subtotal.
      const tcsAmt = subtotal * (Number(tcs_percent) || 0) / 100;
      const total = subtotal - (Number(discount_amount) || 0) + tcsAmt + (Number(extra_charges) || 0) + (Number(round_off) || 0);

      // Atomic: purchase + items + (optional) confirmation all commit or none do.
      db.run('BEGIN');
      db._inTx = true;
      try {
        // excise_exempt: direct (no-TP) purchases update stock but stay out of
        // the excise register. Column-guarded so pre-v28 DBs still work.
        const exemptCol = hasExciseExemptCol(db);
        const roCol = hasColumnCheck(db, 'purchases', 'round_off');
        const pCols = [
          'supplier_id', 'invoice_number', 'tp_number', 'tp_date', 'invoice_date', 'due_date',
          'subtotal', 'tax_amount', 'total_amount', 'status', 'notes', 'created_by',
          'manual_tp_no', 'received_date', 'inward_no', 'inward_date',
          'paid_amount', 'discount_amount', 'tcs_percent', 'extra_charges',
          'transporter_name', 'transporter_address', 'transporter_route', 'vehicle_no',
          'driver_name', 'driver_mobile', 'driver_license', 'transporter_city',
        ];
        if (exemptCol) pCols.push('excise_exempt');
        if (roCol) pCols.push('round_off');
        const pStmt = db.prepare(
          `INSERT INTO purchases (${pCols.join(', ')}) VALUES (${pCols.map(() => '?').join(', ')})`
        );
        const pParams = [
          supplier_id,
          invoice_number || '',
          tp_number || '',
          tp_date || '',
          invoice_date,
          due_date || '',
          subtotal,
          tax_amount,
          total,
          'draft',
          notes || '',
          created_by,
          manual_tp_no || null,
          received_date || null,
          inward_no || null,
          inward_date || null,
          paid_amount || 0,
          discount_amount || 0,
          tcs_percent || 0,
          extra_charges || 0,
          transporter_name || null,
          transporter_address || null,
          transporter_route || null,
          vehicle_no || null,
          driver_name || null,
          driver_mobile || null,
          driver_license || null,
          transporter_city || null,
        ];
        if (exemptCol) pParams.push(data.excise_exempt ? 1 : 0);
        if (roCol) pParams.push(Number(round_off) || 0);
        pStmt.run(pParams);
        purchaseId = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
        pStmt.free();

        const orderedCol = hasColumnCheck(db, 'purchase_items', 'ordered_qty');
        const iStmt = orderedCol
          ? db.prepare(`
            INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount, tp_no, qty_cases, case_size, batch_no, mfg_month, mrp, ordered_qty)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `)
          : db.prepare(`
            INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount, tp_no, qty_cases, case_size, batch_no, mfg_month, mrp)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);
        // unit sync: a linked line's unit is the inventory item's stock
        // unit — quantity posts raw into store_stock, so the label must
        // describe the qty basis, not whatever the client sent.
        const uStmt = db.prepare('SELECT unit FROM inventory_items WHERE id=?');
        for (const item of items) {
          let unit = item.unit || 'units';
          if (item.inventory_item_id) {
            uStmt.bind([item.inventory_item_id]);
            if (uStmt.step()) {
              const invUnit = uStmt.getAsObject().unit;
              if (invUnit) unit = invUnit;
            }
            uStmt.reset();
          }
          const iParams = [purchaseId, item.inventory_item_id || null, item.item_name, item.quantity, unit, item.rate, item.tax_percent || 0, item.total_amount,
            item.tp_no || null, item.qty_cases ?? null, item.case_size ?? null, item.batch_no || null, item.mfg_month || null, item.mrp ?? null];
          if (orderedCol) iParams.push(item.ordered_qty ?? item.quantity);
          iStmt.run(iParams);
        }
        iStmt.free();
        uStmt.free();

        // V2: confirmation routes through PurchaseService -> StockService (store_stock + IN movements).
        if (status === 'confirmed') {
          purchaseService.confirmPurchase(purchaseId);
        } else if (status === 'paid') {
          // V1 compat: non-stock status only.
          db.run("UPDATE purchases SET status='paid' WHERE id=?", [purchaseId]);
        }

        db.run('COMMIT');
        db._inTx = false;
      } catch (inner) {
        try { db.run('ROLLBACK'); } catch (_) {}
        db._inTx = false;
        throw inner;
      }

      saveDb();
      return { success: true, id: purchaseId };
    } catch (e) { return { success: false, error: e.message, code: e.code }; }
  });
  // Daily kitchen buy — one operator action does ALL of: stock-in (purchase,
  // auto-confirmed so movements post), money-out (linked expense row). The
  // two ledgers can never disagree — either everything commits or nothing
  // does. Kitchen items only; liquor buys stay on the TP/purchase path.
  ipcMain.handle('purchases:kitchenBuy', (_, data) => {
    const deny = deniedFor('purchases:kitchenBuy');
    if (deny) return deny;
    const db = getDb();
    const purchaseService = new PurchaseService(db);
    const {
      payee, payment_method, category_id, expense_date, created_by, notes, supplier_id,
    } = data || {};
    const lines = Array.isArray(data?.lines) ? data.lines : [];
    const METHODS = ['cash', 'upi', 'card', 'bank', 'credit'];
    try {
      if (!String(payee || '').trim()) return { success: false, error: 'Payee is required (e.g. Bazaar)' };
      if (!METHODS.includes(payment_method)) return { success: false, error: 'Invalid payment method' };
      if (lines.length === 0) return { success: false, error: 'Add at least one item' };
      for (const l of lines) {
        if (!l.inventory_item_id) return { success: false, error: 'Every line needs an item' };
        const q = Number(l.quantity), amt = Number(l.amount);
        if (!(q > 0)) return { success: false, error: 'Every line needs a quantity' };
        if (!(amt > 0)) return { success: false, error: 'Every line needs a paid amount' };
      }
      // Liquor must never come through here — kitchen scope is enforced
      // server-side, not trusted from the screen.
      const liqCheck = db.prepare(
        `SELECT COUNT(*) AS c FROM inventory_items WHERE id IN (${lines.map(() => '?').join(',')}) AND is_liquor = 1`
      );
      liqCheck.bind(lines.map(l => Number(l.inventory_item_id)));
      liqCheck.step();
      const liqCount = liqCheck.getAsObject().c;
      liqCheck.free();
      if (liqCount > 0) return { success: false, error: 'Liquor items belong in Purchases, not a kitchen buy' };

      const total = lines.reduce((s, l) => s + Number(l.amount), 0);
      const localToday = () => new Date().toLocaleDateString('en-CA');
      const dateStr = String(expense_date || '').slice(0, 10) || localToday();
      // Category fallback: explicit pick → Kitchen Provisions → first kitchen cat.
      const catId = Number(category_id) ||
        db.exec("SELECT id FROM expense_categories WHERE lower(name)='kitchen provisions' LIMIT 1")[0]?.values[0]?.[0] ||
        db.exec("SELECT id FROM expense_categories WHERE grp='kitchen' ORDER BY sort_order LIMIT 1")[0]?.values[0]?.[0] ||
        null;

      let purchaseId = null, expenseNumber = '';
      db.run('BEGIN');
      db._inTx = true;
      try {
        // Vendor pick is optional — FK-guard: null it if the id is stale.
        let supId = Number(supplier_id) || null;
        if (supId) {
          const sChk = db.prepare('SELECT id FROM suppliers WHERE id = ?');
          sChk.bind([supId]); const found = sChk.step(); sChk.free();
          if (!found) supId = null;
        }
        const pStmt = db.prepare(`
          INSERT INTO purchases (supplier_id, invoice_number, tp_number, tp_date, invoice_date, due_date,
            subtotal, tax_amount, total_amount, status, notes, created_by)
          VALUES (?, '', '', '', ?, '', ?, 0, ?, 'draft', ?, ?)
        `);
        pStmt.run([supId, dateStr, total, total, String(notes || `Kitchen buy — ${payee}`).trim(), created_by || null]);
        purchaseId = db.exec('SELECT last_insert_rowid() as id')[0].values[0][0];
        pStmt.free();
        // Traceable bill number for Purchase History + the expense bill_ref.
        const invNo = `KB-${purchaseId}`;
        db.run('UPDATE purchases SET invoice_number = ? WHERE id = ?', [invNo, purchaseId]);

        const orderedCol = hasColumnCheck(db, 'purchase_items', 'ordered_qty');
        const iStmt = orderedCol
          ? db.prepare(`
            INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount, ordered_qty)
            VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)
          `)
          : db.prepare(`
            INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount)
            VALUES (?, ?, ?, ?, ?, ?, 0, ?)
          `);
        const uStmt = db.prepare('SELECT unit, name FROM inventory_items WHERE id=?');
        for (const l of lines) {
          let unit = 'units', itemName = String(l.item_name || '').trim();
          uStmt.bind([Number(l.inventory_item_id)]);
          if (uStmt.step()) {
            const r = uStmt.getAsObject();
            if (r.unit) unit = r.unit;
            if (!itemName) itemName = r.name;
          }
          uStmt.reset();
          const q = Number(l.quantity), amt = Number(l.amount);
          const rate = Math.round((amt / q) * 10000) / 10000;
          const iParams = [purchaseId, Number(l.inventory_item_id), itemName, q, unit, rate, amt];
          if (orderedCol) iParams.push(q);
          iStmt.run(iParams);
        }
        iStmt.free();
        uStmt.free();

        // Stock in — same service path as a confirmed supplier bill.
        purchaseService.confirmPurchase(purchaseId);

        // Money out — 'pending' on credit (pay later), 'paid' otherwise.
        const summary = lines.slice(0, 4)
          .map(l => `${l.item_name || ''} ×${l.quantity}`.trim())
          .join(', ') + (lines.length > 4 ? ` +${lines.length - 4} more` : '');
        const exp = insertExpense(db, {
          expense_date: dateStr,
          category_id: catId,
          payee: String(payee).trim(),
          amount: total,
          payment_method,
          status: payment_method === 'credit' ? 'pending' : 'paid',
          bill_ref: invNo,
          notes: `Kitchen buy · ${summary}`,
          purchase_id: purchaseId,
          created_by: created_by || null,
        });
        expenseNumber = exp.expenseNumber;

        db.run('COMMIT');
        db._inTx = false;
      } catch (inner) {
        try { db.run('ROLLBACK'); } catch (_) {}
        db._inTx = false;
        throw inner;
      }

      emitChanged('service-changed', { scope: 'purchases' });
      saveDb();
      return { success: true, id: purchaseId, expense_number: expenseNumber, total };
    } catch (e) { return { success: false, error: e.message, code: e.code }; }
  });

  // 
  // Full edit of a DRAFT purchase — header fields + complete item
  // replacement, atomic via PurchaseService.updateDraft. Non-draft bills
  // are rejected by the service (stock already moved or reversed).
  ipcMain.handle('purchases:update', (_, id, data) => {
    const deny = deniedFor('purchases:update');
    if (deny) return deny;
    const db = getDb();
    const purchaseService = new PurchaseService(db);
    try {
      purchaseService.updateDraft(id, data || {});
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message, code: e.code }; }
  });

  // Record an actual payment against a bill — amount (defaults to the
  // remaining balance), method, paid date + optional transfer refs. The
  // money-out lands as a paid expense row so drawer, EOD and the register
  // all see it. Kitchen-buy bills reuse their pending payable row.
  ipcMain.handle('purchases:recordPayment', (_, id, data = {}, pin = null) => {
    const deny = permGate('purchases:recordPayment', pin);
    if (deny) return deny;
    const db = getDb();
    try {
      const r = recordPurchasePayment(db, id, data);
      saveDb();
      emitChanged('service-changed', { scope: 'purchases' });
      return r;
    } catch (e) { return { success: false, error: e.message, code: e.code }; }
  });

  ipcMain.handle('purchases:updateStatus', (_, id, status, userId, payOpts = {}, pin = null) => {
    const deny = permGate('purchases:updateStatus', pin);
    if (deny) return deny;
    const db = getDb();
    const purchaseService = new PurchaseService(db);
    try {
      if (status === 'confirmed') {
        // TP guard at the choke point — a liquor bill can't post stock
        // without a TP trail unless it's a marked direct/no-TP purchase.
        // Matches the Purchases workstation's own rule.
        const tStmt = db.prepare(`
          SELECT p.tp_number, ${hasExciseExemptCol(db) ? 'p.excise_exempt' : '0'} AS excise_exempt,
            EXISTS(SELECT 1 FROM purchase_items pi JOIN inventory_items ii ON ii.id = pi.inventory_item_id
                    WHERE pi.purchase_id = p.id AND ii.is_liquor = 1) AS hasLiquor
          FROM purchases p WHERE p.id = ?`);
        tStmt.bind([id]);
        const t = tStmt.step() ? tStmt.getAsObject() : null;
        tStmt.free();
        if (t && Number(t.hasLiquor) && !String(t.tp_number || '').trim() && !Number(t.excise_exempt)) {
          throw new Error('TP No required to confirm a liquor purchase — add the TP or mark the bill No-TP/direct first.');
        }
        // V2: atomic confirm via PurchaseService -> StockService.addToStore
        purchaseService.confirmPurchase(id);
      } else if (status === 'cancelled') {
        // V2: atomic cancel via PurchaseService -> ReversalService -> StockService
        purchaseService.cancelConfirmedPurchase(id);
      } else if (status === 'paid') {
        // V1 compat shim — a bare status flip used to record NOTHING (no
        // date, method, or money-out row). Now it routes through the real
        // pay point; callers that pass no details settle the full balance
        // as 'bank' (never touches the drawer — safest silent default).
        return (() => {
          const r = recordPurchasePayment(db, id, { ...payOpts, created_by: userId });
          saveDb();
          return r;
        })();
      } else {
        throw new Error(`Invalid purchase status transition to '${status}'`);
      }

      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message, code: e.code }; }
  });

  ipcMain.handle('purchases:delete', (_, id, pin = null) => {
    const deny = permGate('purchases:delete', pin);
    if (deny) return deny;
    const db = getDb();
    const purchaseService = new PurchaseService(db);
    try {
      // V2: only draft purchases may be hard-deleted; confirmed/paid/cancelled preserve accounting history.
      purchaseService.deletePurchase(id);
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message, code: e.code }; }
  });

  ipcMain.handle('purchases:updateTp', (_, id, tpNumber, tpDate, pin = null) => {
    const deny = permGate('purchases:updateTp', pin);
    if (deny) return deny;
    const db = getDb();
    try {
      // Supplying a real TP on a direct (excise-exempt) purchase clears the
      // flag — the receipt then appears in excise on its original date.
      const exemptCol = hasExciseExemptCol(db);
      const stmt = exemptCol && (tpNumber || '').trim()
        ? db.prepare('UPDATE purchases SET tp_number=?, tp_date=?, excise_exempt=0 WHERE id=?')
        : db.prepare('UPDATE purchases SET tp_number=?, tp_date=? WHERE id=?');
      stmt.run([tpNumber || '', tpDate || '', id]);
      stmt.free();
      saveDb();
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // ── Supplier dues & payments ledger (ported from wine-shop app, tables via migration v108) ──

  const hasSupplierPaymentsTable = (db) => hasColumnCheck(db, 'supplier_payments', 'receipt_no');
  const hasSupplierDuesTable = (db) => hasColumnCheck(db, 'supplier_dues', 'paid_amount');

  const queryRows = (db, sql, params = []) => {
    const stmt = db.prepare(sql);
    stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    stmt.free();
    return rows;
  };

  const openPurchaseBalances = (db, supplierId) => queryRows(db, `
    SELECT p.id, p.invoice_number, p.invoice_date, p.total_amount, p.paid_amount,
           (p.total_amount - p.paid_amount) AS balance
    FROM purchases p
    WHERE p.supplier_id = ? AND p.status IN ('confirmed','paid')
      AND (p.total_amount - p.paid_amount) > 0.005
    ORDER BY p.invoice_date ASC, p.id ASC`, [supplierId]);

  const openDueBalances = (db, supplierId) => hasSupplierDuesTable(db) ? queryRows(db, `
    SELECT d.id, d.amount, d.paid_amount, d.due_date, d.notes,
           (d.amount - d.paid_amount) AS balance
    FROM supplier_dues d
    WHERE d.supplier_id = ? AND d.status = 'open'
      AND (d.amount - d.paid_amount) > 0.005
    ORDER BY d.due_date ASC, d.id ASC`, [supplierId]) : [];

  ipcMain.handle('purchases:listSupplierDues', (_, supplierId) => {
    const deny = deniedFor('purchases:listSupplierDues'); if (deny) return deny;
    const db = getDb();
    if (!hasSupplierDuesTable(db)) return [];
    const filter = supplierId ? 'WHERE d.supplier_id = ?' : '';
    return queryRows(db, `
      SELECT d.*, s.name AS supplier_name,
             (d.amount - d.paid_amount) AS balance
      FROM supplier_dues d
      LEFT JOIN suppliers s ON s.id = d.supplier_id
      ${filter}
      ORDER BY d.status ASC, d.due_date ASC, d.id ASC`,
      supplierId ? [supplierId] : []);
  });

  ipcMain.handle('purchases:addSupplierDue', (_, data, userId) => {
    const deny = deniedFor('purchases:addSupplierDue'); if (deny) return deny;
    const db = getDb();
    try {
      if (!hasSupplierDuesTable(db)) throw new Error('Supplier dues table missing — restart to apply migration');
      const supplierId = Number(data?.supplierId || data?.supplier_id);
      const amount = Number(data?.amount);
      if (!supplierId) throw new Error('Supplier required');
      if (!Number.isFinite(amount) || amount <= 0) throw new Error('Amount must be greater than zero');
      const sup = queryRows(db, 'SELECT id FROM suppliers WHERE id = ?', [supplierId]);
      if (!sup.length) throw new Error('Supplier not found');
      db.run(`INSERT INTO supplier_dues (supplier_id, amount, due_date, notes, status, created_by)
              VALUES (?,?,?,?,'open',?)`,
        [supplierId, amount, String(data?.dueDate || data?.due_date || ''), String(data?.notes || '').slice(0, 300), userId || null]);
      emitChanged('service-changed', { scope: 'purchases' });
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Cancel a due — only while nothing has been paid against it.
  ipcMain.handle('purchases:cancelSupplierDue', (_, id) => {
    const deny = deniedFor('purchases:cancelSupplierDue'); if (deny) return deny;
    const db = getDb();
    try {
      const d = queryRows(db, 'SELECT * FROM supplier_dues WHERE id = ?', [id])[0];
      if (!d) throw new Error('Due not found');
      if (d.status !== 'open') throw new Error(`Cannot cancel a ${d.status} due`);
      if (Number(d.paid_amount) > 0.005) {
        throw new Error('Payments already applied — void the payment receipt instead');
      }
      db.run("UPDATE supplier_dues SET status='cancelled' WHERE id=?", [id]);
      emitChanged('service-changed', { scope: 'purchases' });
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('purchases:listSupplierPayments', (_, supplierId) => {
    const deny = deniedFor('purchases:listSupplierPayments'); if (deny) return deny;
    const db = getDb();
    if (!hasSupplierPaymentsTable(db)) return [];
    const filter = supplierId ? 'WHERE sp.supplier_id = ?' : '';
    return queryRows(db, `
      SELECT sp.*, s.name AS supplier_name,
             COALESCE(NULLIF(p.invoice_number,''), 'PO-' || printf('%04d', p.id)) AS purchase_label,
             d.notes AS due_notes,
             u.name AS created_by_name
      FROM supplier_payments sp
      LEFT JOIN suppliers s ON s.id = sp.supplier_id
      LEFT JOIN purchases p ON p.id = sp.purchase_id
      LEFT JOIN supplier_dues d ON d.id = sp.due_id
      LEFT JOIN users u ON u.id = sp.created_by
      ${filter}
      ORDER BY sp.paid_at DESC, sp.id DESC`,
      supplierId ? [supplierId] : []);
  });

  // Record a payment. allocations = [{purchaseId|dueId, amount}] — omitted
  // means auto: oldest open purchase bills first, then oldest open dues.
  // Any leftover lands as an unallocated advance row.
  ipcMain.handle('purchases:recordSupplierPayment', (_, data, userId) => {
    const deny = deniedFor('purchases:recordSupplierPayment'); if (deny) return deny;
    const db = getDb();
    try {
      if (!hasSupplierPaymentsTable(db)) throw new Error('Supplier payments table missing — restart to apply migration');
      const supplierId = Number(data?.supplierId || data?.supplier_id);
      const amount = Number(data?.amount);
      const method = String(data?.method || 'cash').toLowerCase();
      if (!supplierId) throw new Error('Supplier required');
      if (!Number.isFinite(amount) || amount <= 0) throw new Error('Amount must be greater than zero');
      const supBankCols = hasColumnCheck(db, 'suppliers', 'bank_account');
      const sup = queryRows(db, `SELECT id, name
        ${supBankCols ? ', bank_account, ifsc, upi_id' : ''} FROM suppliers WHERE id = ?`, [supplierId]);
      if (!sup.length) throw new Error('Supplier not found');
      const supName = String(sup[0].name || '').trim() || 'Supplier';

      // Build the allocation plan — explicit or oldest-first auto.
      const plan = [];
      if (Array.isArray(data?.allocations) && data.allocations.length) {
        const seen = new Set();
        for (const a of data.allocations) {
          const amt = Number(a?.amount);
          if (!Number.isFinite(amt) || amt <= 0) continue;
          if (a?.purchaseId) {
            const key = `p${a.purchaseId}`;
            if (seen.has(key)) continue; seen.add(key);
            plan.push({ type: 'purchase', id: Number(a.purchaseId), amount: amt });
          } else if (a?.dueId) {
            const key = `d${a.dueId}`;
            if (seen.has(key)) continue; seen.add(key);
            plan.push({ type: 'due', id: Number(a.dueId), amount: amt });
          }
        }
      } else {
        let remaining = amount;
        for (const p of openPurchaseBalances(db, supplierId)) {
          if (remaining <= 0.005) break;
          const a = Math.min(remaining, p.balance);
          plan.push({ type: 'purchase', id: p.id, amount: a });
          remaining -= a;
        }
        for (const d of openDueBalances(db, supplierId)) {
          if (remaining <= 0.005) break;
          const a = Math.min(remaining, d.balance);
          plan.push({ type: 'due', id: d.id, amount: a });
          remaining -= a;
        }
      }
      const appliedTotal = plan.reduce((s, a) => s + a.amount, 0);
      if (appliedTotal - amount > 0.005) throw new Error('Allocations exceed the payment amount');

      // Receipt number — sequential per app DB (SP-0001…), void-safe.
      const seq = queryRows(db, 'SELECT COUNT(DISTINCT receipt_no) AS c FROM supplier_payments')[0]?.c || 0;
      const receiptNo = `SP-${String(seq + 1).padStart(4, '0')}`;
      const paidAt = String(data?.paidAt || '').trim() || null;
      const notes = String(data?.notes || '').slice(0, 300);
      // paid_to = who actually received the money (supplier contact, or the
      // owner collecting on their behalf); txn_ref = cheque/UTR/txn no.
      const paidTo = String(data?.paidTo || '').trim().slice(0, 120);
      const txnRef = String(data?.txnRef || '').trim().slice(0, 80);
      const hasPaidToCol = hasColumnCheck(db, 'supplier_payments', 'paid_to');
      const hasTxnRefCol = hasColumnCheck(db, 'supplier_payments', 'txn_ref');

      const applied = [];
      let expenseBooked = null;
      db.run('BEGIN TRANSACTION');
      try {
        const insertPay = db.prepare(`INSERT INTO supplier_payments
          (receipt_no, supplier_id, amount, payment_method, paid_at, notes,
           ${hasPaidToCol ? 'paid_to, ' : ''}${hasTxnRefCol ? 'txn_ref, ' : ''}purchase_id, due_id, voided, created_by)
          VALUES (?,?,?,?,COALESCE(?, datetime('now','localtime')),?,${hasPaidToCol ? '?,' : ''}${hasTxnRefCol ? '?,' : ''}?,?,0,?)`);
        const payArgs = (amt, note, purchaseId, dueId) => [
          receiptNo, supplierId, amt, method, paidAt, note,
          ...(hasPaidToCol ? [paidTo] : []), ...(hasTxnRefCol ? [txnRef] : []),
          purchaseId, dueId, userId || null,
        ];
        for (const a of plan) {
          if (a.type === 'purchase') {
            const p = queryRows(db,
              "SELECT id, total_amount, paid_amount, status FROM purchases WHERE id=? AND supplier_id=?", [a.id, supplierId])[0];
            if (!p) throw new Error(`Purchase #${a.id} not found for this supplier`);
            const bal = Number(p.total_amount) - Number(p.paid_amount);
            if (a.amount - bal > 0.005) throw new Error(`Payment exceeds balance on purchase #${a.id}`);
            const newPaid = Number(p.paid_amount) + a.amount;
            db.run(`UPDATE purchases SET paid_amount=?,
                    status = CASE WHEN ? >= total_amount - 0.005 AND status='confirmed' THEN 'paid' ELSE status END
                    WHERE id=?`, [newPaid, newPaid, a.id]);
            insertPay.run(payArgs(a.amount, notes, a.id, null));
            applied.push({ purchaseId: a.id, amount: a.amount });
          } else {
            const d = queryRows(db,
              "SELECT id, amount, paid_amount, status FROM supplier_dues WHERE id=? AND supplier_id=?", [a.id, supplierId])[0];
            if (!d) throw new Error(`Due #${a.id} not found for this supplier`);
            if (d.status !== 'open') throw new Error(`Due #${a.id} is ${d.status}`);
            const bal = Number(d.amount) - Number(d.paid_amount);
            if (a.amount - bal > 0.005) throw new Error(`Payment exceeds balance on due #${a.id}`);
            const newPaid = Number(d.paid_amount) + a.amount;
            db.run(`UPDATE supplier_dues SET paid_amount=?,
                    status = CASE WHEN ? >= amount - 0.005 THEN 'paid' ELSE status END
                    WHERE id=?`, [newPaid, newPaid, a.id]);
            insertPay.run(payArgs(a.amount, notes, null, a.id));
            applied.push({ dueId: a.id, amount: a.amount });
          }
        }
        const leftover = amount - appliedTotal;
        if (leftover > 0.005) {
          insertPay.run(payArgs(leftover, notes ? `${notes} · advance` : 'advance', null, null));
          applied.push({ advance: leftover });
        }
        insertPay.free();

        // Money-out — the ledger tracks balances, but the drawer/EOD only see
        // expense rows. Book ONE paid expense for the whole receipt (allocations
        // are internal bookkeeping; the money left once). bill_ref = receipt_no
        // so voidSupplierPayment can find and void the same row.
        if (hasColumnCheck(db, 'expenses', 'expense_number')) {
          let catId = oneRow(db, `SELECT id FROM expense_categories WHERE lower(name) = 'supplier payment'`)?.id
            || oneRow(db, `SELECT id FROM expense_categories WHERE grp = 'finance' ORDER BY sort_order LIMIT 1`)?.id
            || null;
          if (catId == null && hasColumnCheck(db, 'expense_categories', 'name')) {
            try {
              db.run(`INSERT INTO expense_categories (name, grp, sort_order)
                SELECT 'Supplier Payment', 'finance', COALESCE((SELECT MAX(sort_order) FROM expense_categories), 0) + 1`);
              catId = db.exec('SELECT last_insert_rowid() AS id')[0].values[0][0];
            } catch (_) { catId = null; }
          }
          const expMethod = PAY_METHODS.includes(method) ? method : 'bank';
          const paidDay = String(paidAt || '').slice(0, 10) || new Date().toLocaleDateString('en-CA');
          const { id: eid } = insertExpense(db, {
            expense_date: paidDay,
            category_id: catId,
            payee: supName,
            supplier_id: supplierId,
            staff_id: null,
            amount,
            payment_method: expMethod,
            status: 'paid',
            paid_date: paidDay,
            bill_ref: receiptNo,
            notes: `${paidTo ? `→ ${paidTo} · ` : ''}${notes || `Supplier payment — ${receiptNo}`}`,
            purchase_id: null,   // multi-target receipt — not a single bill's payable
            created_by: userId || null,
            // Transfer details ride on the expense so EOD/money-out shows the
            // full picture (supplier's saved account, or the typed ref).
            bank_account: expMethod === 'bank' || expMethod === 'card' ? (sup[0].bank_account || null) : null,
            ifsc: expMethod === 'bank' || expMethod === 'card' ? (sup[0].ifsc || null) : null,
            upi_id: expMethod === 'upi' ? (sup[0].upi_id || null) : null,
            txn_ref: txnRef || null,
          });
          expenseBooked = eid;
        }
        db.run('COMMIT');
      } catch (e) {
        db.run('ROLLBACK');
        throw e;
      }
      emitChanged('service-changed', { scope: 'purchases' });
      saveDb();
      return { success: true, receipt_no: receiptNo, applied, expense_id: expenseBooked };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Void a whole receipt — restores paid_amount on every target and flips
  // auto-settled statuses back (paid bill → confirmed, paid due → open).
  ipcMain.handle('purchases:voidSupplierPayment', (_, receiptNo, reason) => {
    const deny = deniedFor('purchases:voidSupplierPayment'); if (deny) return deny;
    const db = getDb();
    try {
      const rows = queryRows(db,
        'SELECT * FROM supplier_payments WHERE receipt_no=? AND voided=0', [receiptNo]);
      if (!rows.length) throw new Error('No live payment found for that receipt');
      db.run('BEGIN TRANSACTION');
      try {
        for (const sp of rows) {
          if (sp.purchase_id) {
            db.run(`UPDATE purchases SET paid_amount = MAX(0, paid_amount - ?),
                    status = CASE WHEN status='paid' AND total_amount - paid_amount + ? > 0.005 THEN 'confirmed' ELSE status END
                    WHERE id=?`, [sp.amount, sp.amount, sp.purchase_id]);
          }
          if (sp.due_id) {
            db.run(`UPDATE supplier_dues SET paid_amount = MAX(0, paid_amount - ?),
                    status = CASE WHEN status='paid' AND amount - paid_amount + ? > 0.005 THEN 'open' ELSE status END
                    WHERE id=?`, [sp.amount, sp.amount, sp.due_id]);
          }
        }
        const why = String(reason || '').slice(0, 200);
        db.run(`UPDATE supplier_payments SET voided=1,
                notes = CASE WHEN ? != '' THEN COALESCE(notes,'') || ' · VOID: ' || ? ELSE notes END
                WHERE receipt_no=? AND voided=0`, [why, why, receiptNo]);
        // Hand the money back to the drawer/EOD — void the expense row this
        // receipt booked (bill_ref match, never a purchase-linked payable).
        if (hasColumnCheck(db, 'expenses', 'expense_number')) {
          db.run(`UPDATE expenses SET status='void',
                  voided_at = datetime('now','localtime'),
                  void_reason = ?, updated_at = datetime('now','localtime')
                  WHERE bill_ref = ? AND purchase_id IS NULL AND status = 'paid'`,
            [why || `Voided receipt ${receiptNo}`, receiptNo]);
        }
        db.run('COMMIT');
      } catch (e) {
        db.run('ROLLBACK');
        throw e;
      }
      emitChanged('service-changed', { scope: 'purchases' });
      saveDb();
      return { success: true, voided: rows.length };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('purchases:deleteSupplier', (_, id) => {
    const deny = deniedFor('purchases:deleteSupplier'); if (deny) return deny;
    const db = getDb();
    try {
      const pStmt = db.prepare('SELECT COUNT(*) c FROM purchases WHERE supplier_id = ?');
      pStmt.bind([id]); pStmt.step();
      const purchaseRefs = pStmt.getAsObject().c; pStmt.free();
      const expenseRefs = hasColumnCheck(db, 'expenses', 'supplier_id') ? (() => {
        const eStmt = db.prepare('SELECT COUNT(*) c FROM expenses WHERE supplier_id = ?');
        eStmt.bind([id]); eStmt.step();
        const c = eStmt.getAsObject().c; eStmt.free(); return c;
      })() : 0;
      const refCount = (table) => {
        const st = db.prepare(`SELECT COUNT(*) c FROM ${table} WHERE supplier_id = ?`);
        st.bind([id]); st.step(); const c = st.getAsObject().c; st.free(); return c;
      };
      const duesRefs = hasSupplierDuesTable(db) ? refCount('supplier_dues') : 0;
      const payRefs = hasSupplierPaymentsTable(db) ? refCount('supplier_payments') : 0;
      if (purchaseRefs > 0 || expenseRefs > 0 || duesRefs > 0 || payRefs > 0) {
        return { success: false, error: `Supplier has ${purchaseRefs} purchase(s), ${duesRefs} due(s), ${payRefs} payment(s) and ${expenseRefs} expense(s) — merge it into another supplier instead of deleting.` };
      }
      // Unpin preferred-supplier links so items survive cleanly.
      if (hasColumnCheck(db, 'inventory_items', 'preferred_supplier_id')) {
        db.run('UPDATE inventory_items SET preferred_supplier_id = NULL WHERE preferred_supplier_id = ?', [id]);
      }
      db.run('DELETE FROM suppliers WHERE id = ?', [id]);
      emitChanged('service-changed', { scope: 'purchases' });
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // Merge one supplier INTO another — every FK (purchases, dues, payments,
  // expenses, pinned brands) re-points to the keeper in ONE transaction,
  // then the loser row is deleted. This is the self-serve path for
  // duplicate supplier rows that plain delete can never touch.
  ipcMain.handle('purchases:mergeSupplier', (_, fromId, toId) => {
    const deny = deniedFor('purchases:mergeSupplier'); if (deny) return deny;
    const db = getDb();
    try {
      fromId = Number(fromId); toId = Number(toId);
      if (!fromId || !toId) throw new Error('Pick both suppliers');
      if (fromId === toId) throw new Error('Cannot merge a supplier into itself');
      const from = queryRows(db, 'SELECT id, name FROM suppliers WHERE id=?', [fromId])[0];
      const to = queryRows(db, 'SELECT id, name FROM suppliers WHERE id=?', [toId])[0];
      if (!from || !to) throw new Error('Supplier not found');

      const countRefs = (sql) => {
        const st = db.prepare(sql); st.bind([fromId]); st.step();
        const c = st.getAsObject().c; st.free(); return c;
      };
      const hasExp = hasColumnCheck(db, 'expenses', 'supplier_id');
      const hasPin = hasColumnCheck(db, 'inventory_items', 'preferred_supplier_id');
      const moved = {
        purchases: countRefs('SELECT COUNT(*) c FROM purchases WHERE supplier_id=?'),
        dues: hasSupplierDuesTable(db) ? countRefs('SELECT COUNT(*) c FROM supplier_dues WHERE supplier_id=?') : 0,
        payments: hasSupplierPaymentsTable(db) ? countRefs('SELECT COUNT(*) c FROM supplier_payments WHERE supplier_id=?') : 0,
        expenses: hasExp ? countRefs('SELECT COUNT(*) c FROM expenses WHERE supplier_id=?') : 0,
        items: hasPin ? countRefs('SELECT COUNT(*) c FROM inventory_items WHERE preferred_supplier_id=?') : 0,
      };

      db.run('BEGIN TRANSACTION');
      try {
        db.run('UPDATE purchases SET supplier_id=? WHERE supplier_id=?', [toId, fromId]);
        if (hasSupplierDuesTable(db)) db.run('UPDATE supplier_dues SET supplier_id=? WHERE supplier_id=?', [toId, fromId]);
        if (hasSupplierPaymentsTable(db)) db.run('UPDATE supplier_payments SET supplier_id=? WHERE supplier_id=?', [toId, fromId]);
        if (hasExp) db.run('UPDATE expenses SET supplier_id=? WHERE supplier_id=?', [toId, fromId]);
        if (hasPin) db.run('UPDATE inventory_items SET preferred_supplier_id=? WHERE preferred_supplier_id=?', [toId, fromId]);
        db.run('DELETE FROM suppliers WHERE id=?', [fromId]);
        const actor = getActor();
        writeAudit(db, {
          actorId: actor?.id || null, actorName: actor?.name || null,
          action: 'supplier_merge', entityType: 'supplier', entityId: toId,
          entityLabel: `${from.name} → ${to.name}`,
          detail: `moved ${moved.purchases} purchases, ${moved.dues} dues, ${moved.payments} payments, ${moved.expenses} expenses, ${moved.items} pinned items`,
        });
        db.run('COMMIT');
      } catch (e) {
        try { db.run('ROLLBACK') } catch (_) {}
        throw e;
      }
      emitChanged('service-changed', { scope: 'purchases' });
      saveDb();
      return { success: true, moved, mergedInto: to.name };
    } catch (e) { return { success: false, error: e.message }; }
  });
}

module.exports = { registerPurchasesHandlers };
