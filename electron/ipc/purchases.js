// electron/ipc/purchases.js
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');
const { PurchaseService } = require('../../services/commercial/PurchaseService');
const { insertExpense, payExpenseRow } = require('./expenses');
const { emitChanged } = require('../utils/events');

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
  ];

  ipcMain.handle('purchases:addSupplier', (_, data) => {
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

  // Purchases
  ipcMain.handle('purchases:getAll', () => {
    const db = getDb();
    const hideNtp = nonTpHidden(db) && hasExciseExemptCol(db);
    const stmt = db.prepare(`
      SELECT p.*, s.name as supplier_name,
        (SELECT COUNT(*) FROM purchase_items pi WHERE pi.purchase_id = p.id) as item_count
      FROM purchases p
      LEFT JOIN suppliers s ON p.supplier_id=s.id
      ${hideNtp ? 'WHERE COALESCE(p.excise_exempt,0)=0' : ''}
      ORDER BY p.created_at DESC
    `);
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

  ipcMain.handle('purchases:getById', (_, id) => {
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
      const total = subtotal;

      // Atomic: purchase + items + (optional) confirmation all commit or none do.
      db.run('BEGIN');
      db._inTx = true;
      try {
        // excise_exempt: direct (no-TP) purchases update stock but stay out of
        // the excise register. Column-guarded so pre-v28 DBs still work.
        const exemptCol = hasExciseExemptCol(db);
        const pStmt = exemptCol
          ? db.prepare(`
            INSERT INTO purchases (supplier_id, invoice_number, tp_number, tp_date, invoice_date, due_date, subtotal, tax_amount, total_amount, status, notes, created_by,
              manual_tp_no, received_date, inward_no, inward_date, paid_amount, discount_amount, tcs_percent, extra_charges,
              transporter_name, transporter_address, transporter_route, vehicle_no, driver_name, driver_mobile, driver_license, transporter_city, excise_exempt)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `)
          : db.prepare(`
            INSERT INTO purchases (supplier_id, invoice_number, tp_number, tp_date, invoice_date, due_date, subtotal, tax_amount, total_amount, status, notes, created_by,
              manual_tp_no, received_date, inward_no, inward_date, paid_amount, discount_amount, tcs_percent, extra_charges,
              transporter_name, transporter_address, transporter_route, vehicle_no, driver_name, driver_mobile, driver_license, transporter_city)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);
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
    const db = getDb();
    const purchaseService = new PurchaseService(db);
    const {
      payee, payment_method, category_id, expense_date, created_by, notes,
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
        const pStmt = db.prepare(`
          INSERT INTO purchases (supplier_id, invoice_number, tp_number, tp_date, invoice_date, due_date,
            subtotal, tax_amount, total_amount, status, notes, created_by)
          VALUES (NULL, '', '', '', ?, '', ?, 0, ?, 'draft', ?, ?)
        `);
        pStmt.run([dateStr, total, total, String(notes || `Kitchen buy — ${payee}`).trim(), created_by || null]);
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
  ipcMain.handle('purchases:recordPayment', (_, id, data = {}) => {
    const db = getDb();
    try {
      const r = recordPurchasePayment(db, id, data);
      saveDb();
      emitChanged('service-changed', { scope: 'purchases' });
      return r;
    } catch (e) { return { success: false, error: e.message, code: e.code }; }
  });

  ipcMain.handle('purchases:updateStatus', (_, id, status, userId, payOpts = {}) => {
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

  ipcMain.handle('purchases:delete', (_, id) => {
    const db = getDb();
    const purchaseService = new PurchaseService(db);
    try {
      // V2: only draft purchases may be hard-deleted; confirmed/paid/cancelled preserve accounting history.
      purchaseService.deletePurchase(id);
      saveDb();
      return { success: true };
    } catch (e) { return { success: false, error: e.message, code: e.code }; }
  });

  ipcMain.handle('purchases:updateTp', (_, id, tpNumber, tpDate) => {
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
}

module.exports = { registerPurchasesHandlers };
