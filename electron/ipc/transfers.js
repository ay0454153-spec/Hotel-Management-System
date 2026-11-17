// electron/ipc/transfers.js
// Inter-hotel stock transfer — internal sale order. NTP-pool stock moves
// to the owner's other hotel(s) at a user-chosen rate. Stock can go
// negative (client rule: NTP only, no availability check). Movements are
// 'out' + reason='transfer_out' + reference_type='transfer' so the excise
// pool replay attributes the whole qty to the exempt pool and the
// register keeps it out of sales (other_out, not bill-linked).
const { ipcMain } = require('electron');
const { getDb, saveDb } = require('../../database/db');
const { deniedFor } = require('../utils/guard');

function one(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const row = stmt.step() ? stmt.getAsObject() : null;
  stmt.free();
  return row;
}

function all(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

function run(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.run(params);
  stmt.free();
}

const PAYMENT_METHODS = new Set(['cash', 'upi', 'card', 'bank', 'credit']);

function nextTransferNo(db) {
  const row = one(db, "SELECT transfer_no FROM stock_transfers ORDER BY id DESC LIMIT 1");
  const m = row && String(row.transfer_no || '').match(/^TRF-(\d+)$/);
  return `TRF-${String((m ? +m[1] : 0) + 1).padStart(4, '0')}`;
}

function registerTransferHandlers() {
  // --- Receivers -----------------------------------------------------------
  ipcMain.handle('transfers:listReceivers', () => {
    const deny = deniedFor('transfers:listReceivers');
    if (deny) return deny;
    const db = getDb();
    return all(db, 'SELECT * FROM transfer_receivers WHERE active = 1 ORDER BY name');
  });

  ipcMain.handle('transfers:addReceiver', (_, data) => {
    const deny = deniedFor('transfers:addReceiver');
    if (deny) return deny;
    const db = getDb();
    const name = String(data?.name || '').trim();
    if (!name) return { success: false, error: 'Receiver name is required' };
    try {
      run(db,
        'INSERT INTO transfer_receivers (name, address, phone) VALUES (?, ?, ?)',
        [name, String(data?.address || '').trim(), String(data?.phone || '').trim()]);
      const row = one(db, 'SELECT * FROM transfer_receivers ORDER BY id DESC LIMIT 1');
      saveDb();
      return { success: true, receiver: row };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // --- Create --------------------------------------------------------------
  ipcMain.handle('transfers:create', (_, data) => {
    const deny = deniedFor('transfers:create');
    if (deny) return deny;
    const db = getDb();
    const receiverId = Number(data?.receiver_id);
    const receiver = receiverId
      ? one(db, 'SELECT * FROM transfer_receivers WHERE id = ? AND active = 1', [receiverId])
      : null;
    if (!receiver) return { success: false, error: 'Choose a receiver hotel' };

    const lines = (Array.isArray(data?.items) ? data.items : [])
      .map(l => ({ id: Number(l.inventory_item_id), qty: Number(l.qty), rate: Number(l.rate) || 0 }))
      .filter(l => l.id && l.qty > 0);
    if (!lines.length) return { success: false, error: 'Add at least one item' };

    const pay = String(data?.payment_method || 'cash').toLowerCase();
    const payment = PAYMENT_METHODS.has(pay) ? pay : 'cash';
    const date = String(data?.transfer_date || '').slice(0, 10)
      || new Date().toLocaleDateString('en-CA');
    const createdBy = data?.created_by || null;

    // Resolve item rows once — parent-brand shells can't transfer (no stock).
    const itemRows = lines.map(l => one(db,
      'SELECT id, name, is_parent_brand, scm_item_code FROM inventory_items WHERE id = ?', [l.id]));
    const shell = itemRows.find(r => r && Number(r.is_parent_brand));
    if (shell) return { success: false, error: `"${shell.name}" is a brand — transfer its sub-brand sizes` };
    if (itemRows.some(r => !r)) return { success: false, error: 'An item no longer exists' };

    const totalQty = lines.reduce((s, l) => s + l.qty, 0);
    const totalAmt = lines.reduce((s, l) => s + l.qty * l.rate, 0);
    const no = nextTransferNo(db);

    let trId = null; // hoisted — success return references it outside the tx
    try {
      db.run('BEGIN TRANSACTION');
      run(db,
        `INSERT INTO stock_transfers
         (transfer_no, receiver_id, transfer_date, payment_method, status,
          total_qty, total_amount, notes, created_by)
         VALUES (?, ?, ?, ?, 'confirmed', ?, ?, ?, ?)`,
        [no, receiverId, date, payment, totalQty, totalAmt,
         String(data?.notes || '').trim(), createdBy]);
      trId = one(db, 'SELECT last_insert_rowid() AS id')?.id;

      lines.forEach((l, i) => {
        const it = itemRows[i];
        run(db,
          `INSERT INTO stock_transfer_items
           (transfer_id, inventory_item_id, qty, rate, amount, scm_item_code)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [trId, l.id, l.qty, l.rate, +(l.qty * l.rate).toFixed(2),
           it.scm_item_code || '']);
        // NTP-only out — reason='transfer_out' makes the pool replay take the
        // whole qty from exempt stock (negative allowed, client rule).
        run(db,
          `INSERT INTO stock_movements
           (inventory_item_id, movement_type, quantity, reference_type,
            reference_id, reason, notes, created_by, created_at)
           VALUES (?, 'out', ?, 'transfer', ?, 'transfer_out', ?, ?, datetime('now','localtime'))`,
          [l.id, l.qty, trId, `To ${receiver.name} · ${no}`, createdBy]);
        run(db,
          'UPDATE inventory_items SET current_stock = COALESCE(current_stock,0) - ? WHERE id = ?',
          [l.qty, l.id]);
      });
      db.run('COMMIT');
    } catch (e) {
      try { db.run('ROLLBACK') } catch (_) {}
      return { success: false, error: e.message };
    }
    saveDb();
    return { success: true, id: trId, transfer_no: no, total_amount: totalAmt };
  });

  // --- List / detail --------------------------------------------------------
  ipcMain.handle('transfers:list', (_, filter = {}) => {
    const deny = deniedFor('transfers:list');
    if (deny) return deny;
    const db = getDb();
    const where = [];
    const params = [];
    if (filter.start) { where.push('t.transfer_date >= ?'); params.push(filter.start); }
    if (filter.end) { where.push('t.transfer_date <= ?'); params.push(filter.end); }
    if (filter.receiver_id) { where.push('t.receiver_id = ?'); params.push(Number(filter.receiver_id)); }
    if (filter.status) { where.push('t.status = ?'); params.push(filter.status); }
    return all(db,
      `SELECT t.*, r.name AS receiver_name, u.name AS created_by_name,
        (SELECT COUNT(*) FROM stock_transfer_items i WHERE i.transfer_id = t.id) AS item_count
       FROM stock_transfers t
       JOIN transfer_receivers r ON r.id = t.receiver_id
       LEFT JOIN users u ON u.id = t.created_by
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY t.transfer_date DESC, t.id DESC`, params);
  });

  ipcMain.handle('transfers:detail', (_, id) => {
    const deny = deniedFor('transfers:detail');
    if (deny) return deny;
    const db = getDb();
    const t = one(db,
      `SELECT t.*, r.name AS receiver_name, r.address AS receiver_address,
              r.phone AS receiver_phone, u.name AS created_by_name
       FROM stock_transfers t
       JOIN transfer_receivers r ON r.id = t.receiver_id
       LEFT JOIN users u ON u.id = t.created_by
       WHERE t.id = ?`, [Number(id)]);
    if (!t) return null;
    t.items = all(db,
      `SELECT i.*, ii.name AS item_name, ii.bottle_size_ml, ii.unit
       FROM stock_transfer_items i
       JOIN inventory_items ii ON ii.id = i.inventory_item_id
       WHERE i.transfer_id = ? ORDER BY i.id`, [t.id]);
    return t;
  });

  // --- Cancel — stock comes back via reversal movements ----------------------
  ipcMain.handle('transfers:cancel', (_, id, userId) => {
    const deny = deniedFor('transfers:cancel');
    if (deny) return deny;
    const db = getDb();
    const t = one(db, 'SELECT * FROM stock_transfers WHERE id = ?', [Number(id)]);
    if (!t) return { success: false, error: 'Transfer not found' };
    if (t.status === 'cancelled') return { success: false, error: 'Already cancelled' };

    const items = all(db,
      `SELECT i.*, ii.name AS item_name, r.name AS receiver_name
       FROM stock_transfer_items i
       JOIN inventory_items ii ON ii.id = i.inventory_item_id
       JOIN stock_transfers t ON t.id = i.transfer_id
       JOIN transfer_receivers r ON r.id = t.receiver_id
       WHERE i.transfer_id = ?`, [t.id]);
    const recvName = items[0]?.receiver_name || '';
    const groupId = `trf-cancel-${t.id}-${Date.now()}`;

    try {
      db.run('BEGIN TRANSACTION');
      for (const it of items) {
        const orig = one(db,
          `SELECT id FROM stock_movements
           WHERE reference_type = 'transfer' AND reference_id = ?
             AND inventory_item_id = ? AND movement_type = 'out'
             AND is_reversal = 0`,
          [t.id, it.inventory_item_id]);
        // Reversal 'in' — reference_type='transfer' (not 'purchase') so the
        // excise replay pools it as exempt and the pair is excluded from
        // the register via is_reversal/related_movement_id.
        run(db,
          `INSERT INTO stock_movements
           (inventory_item_id, movement_type, quantity, reference_type,
            reference_id, reason, notes, is_reversal, related_movement_id,
            reversal_group_id, created_by, created_at)
           VALUES (?, 'in', ?, 'transfer', ?, 'transfer_in',
             ?, 1, ?, ?, ?, datetime('now','localtime'))`,
          [it.inventory_item_id, it.qty, t.id,
           `Return from ${recvName} · ${t.transfer_no} (cancelled)`,
           orig ? orig.id : null, groupId, userId || null]);
        run(db,
          'UPDATE inventory_items SET current_stock = COALESCE(current_stock,0) + ? WHERE id = ?',
          [it.qty, it.inventory_item_id]);
      }
      run(db,
        "UPDATE stock_transfers SET status='cancelled', cancelled_at=datetime('now','localtime') WHERE id=?",
        [t.id]);
      db.run('COMMIT');
    } catch (e) {
      try { db.run('ROLLBACK') } catch (_) {}
      return { success: false, error: e.message };
    }
    saveDb();
    return { success: true };
  });

  // --- Report — register + per-receiver summary ------------------------------
  ipcMain.handle('transfers:report', (_, filter = {}) => {
    const deny = deniedFor('transfers:report');
    if (deny) return deny;
    const db = getDb();
    // Register lists every status — cancelled rows stay visible for audit.
    // The per-receiver summary and the panel's totals count confirmed only.
    const where = [];
    const params = [];
    if (filter.start) { where.push('t.transfer_date >= ?'); params.push(filter.start); }
    if (filter.end) { where.push('t.transfer_date <= ?'); params.push(filter.end); }
    if (filter.receiver_id) { where.push('t.receiver_id = ?'); params.push(Number(filter.receiver_id)); }
    const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const confirmedSql = whereSql ? `${whereSql} AND t.status = 'confirmed'`
      : "WHERE t.status = 'confirmed'";

    const transfers = all(db,
      `SELECT t.*, r.name AS receiver_name,
        (SELECT COUNT(*) FROM stock_transfer_items i WHERE i.transfer_id = t.id) AS item_count
       FROM stock_transfers t
       JOIN transfer_receivers r ON r.id = t.receiver_id
       ${whereSql}
       ORDER BY t.transfer_date DESC, t.id DESC`, params);

    const items = all(db,
      `SELECT i.*, ii.name AS item_name, ii.bottle_size_ml,
              t.transfer_no, t.transfer_date, r.name AS receiver_name
       FROM stock_transfer_items i
       JOIN inventory_items ii ON ii.id = i.inventory_item_id
       JOIN stock_transfers t ON t.id = i.transfer_id
       JOIN transfer_receivers r ON r.id = t.receiver_id
       ${whereSql}
       ORDER BY t.transfer_date DESC, i.id`, params);

    const byReceiver = all(db,
      `SELECT r.name AS receiver_name,
        COUNT(DISTINCT t.id) AS transfers,
        SUM(t.total_qty) AS total_qty, SUM(t.total_amount) AS total_amount
       FROM stock_transfers t
       JOIN transfer_receivers r ON r.id = t.receiver_id
       ${confirmedSql}
       GROUP BY r.id ORDER BY total_amount DESC`, params);

    return { transfers, items, byReceiver };
  });
}

module.exports = { registerTransferHandlers };
