// scripts/menu-price-import.js
// Reusable client menu-price import utility.
// Pure matching/validation logic + a sql.js-backed runner. Read-only unless
// apply() is invoked. No fuzzy auto-matching, no item creation, no writes to
// anything except menu_items.price for exact unique matches.

const norm = (s) => (s == null ? '' : String(s)).replace(/\s+/g, ' ').trim().toLowerCase();

// Validate a client price cell. Returns { ok, value, reason }.
function validatePrice(raw) {
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    return { ok: false, value: null, reason: 'blank' };
  }
  const str = String(raw).trim();
  // Reject anything that isn't a plain number (allow digits, one dot, optional -).
  if (!/^-?\d+(\.\d+)?$/.test(str)) {
    return { ok: false, value: null, reason: 'non-numeric' };
  }
  const n = Number(str);
  if (!Number.isFinite(n)) return { ok: false, value: null, reason: 'non-numeric' };
  if (n < 0) return { ok: false, value: n, reason: 'negative' };
  if (n === 0) return { ok: false, value: n, reason: 'zero' };
  // Precision: DB stores REAL; reject >2 decimal places as unreasonable for currency.
  const decimals = (str.split('.')[1] || '').length;
  if (decimals > 2) return { ok: false, value: n, reason: 'precision' };
  return { ok: true, value: n, reason: null };
}

// Build a lookup of DB menu items keyed by normalized category+item.
// rows: [{id, name, price, category_id, category_name}]
function buildDbIndex(menuRows) {
  const byKey = new Map();   // normCat + '|' + normItem -> [rows]
  const byItem = new Map();  // normItem -> [rows] (for category-mismatch detection)
  for (const r of menuRows) {
    const k = norm(r.category_name) + '|' + norm(r.name);
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(r);
    const ik = norm(r.name);
    if (!byItem.has(ik)) byItem.set(ik, []);
    byItem.get(ik).push(r);
  }
  return { byKey, byItem };
}

// Classify one client row against the DB index.
// Returns { action, dbItem, currentPrice, reason }
function classify(clientRow, index) {
  const priceCheck = validatePrice(clientRow.price);
  const key = norm(clientRow.category) + '|' + norm(clientRow.item);
  const matches = index.byKey.get(key) || [];

  if (matches.length > 1) {
    return { action: 'AMBIGUOUS', dbItem: null, currentPrice: null, reason: `${matches.length} db rows match`, priceCheck };
  }
  if (matches.length === 0) {
    // Item exists under a different category?
    const itemMatches = index.byItem.get(norm(clientRow.item)) || [];
    if (itemMatches.length > 0) {
      const cats = [...new Set(itemMatches.map(m => m.category_name))];
      return { action: 'CATEGORY_MISMATCH', dbItem: null, currentPrice: null, reason: `item exists under: ${cats.join(', ')}`, priceCheck };
    }
    return { action: 'UNMATCHED', dbItem: null, currentPrice: null, reason: 'no db match', priceCheck };
  }

  const dbItem = matches[0];
  if (!priceCheck.ok) {
    return { action: 'INVALID_PRICE', dbItem, currentPrice: dbItem.price, reason: priceCheck.reason, priceCheck };
  }
  const current = Number(dbItem.price);
  if (Math.abs(current - priceCheck.value) < 0.005) {
    return { action: 'ALREADY_SAME', dbItem, currentPrice: current, reason: null, priceCheck };
  }
  return { action: 'UPDATE_PRICE', dbItem, currentPrice: current, reason: null, priceCheck };
}

// Full preview over client rows. Returns { rows, totals }.
function preview(clientRows, menuRows) {
  const index = buildDbIndex(menuRows);
  const rows = clientRows.map((cr, i) => {
    const c = classify(cr, index);
    return {
      row: i + 1,
      category: cr.category,
      item: cr.item,
      clientPrice: cr.price,
      dbItemId: c.dbItem ? c.dbItem.id : null,
      currentPrice: c.currentPrice,
      action: c.action,
      reason: c.reason,
      newPrice: c.priceCheck && c.priceCheck.ok ? c.priceCheck.value : null
    };
  });
  const totals = {
    source_rows: rows.length,
    valid_rows: rows.filter(r => r.action !== 'INVALID_PRICE').length,
    exact_matches: rows.filter(r => ['UPDATE_PRICE', 'ALREADY_SAME'].includes(r.action)).length,
    updates: rows.filter(r => r.action === 'UPDATE_PRICE').length,
    unchanged: rows.filter(r => r.action === 'ALREADY_SAME').length,
    unmatched: rows.filter(r => r.action === 'UNMATCHED').length,
    ambiguous: rows.filter(r => r.action === 'AMBIGUOUS').length,
    category_mismatch: rows.filter(r => r.action === 'CATEGORY_MISMATCH').length,
    invalid: rows.filter(r => r.action === 'INVALID_PRICE').length
  };
  return { rows, totals };
}

// Apply only UPDATE_PRICE rows, inside a single transaction. Updates ONLY
// menu_items.price — never touches id/name/category/recipe/inventory/tax.
// Returns { updated, skipped }. Throws (and rolls back) on any db error.
function apply(db, previewRows) {
  const updates = previewRows.filter(r => r.action === 'UPDATE_PRICE' && r.dbItemId != null);
  db.run('BEGIN');
  try {
    const stmt = db.prepare('UPDATE menu_items SET price = ? WHERE id = ?');
    for (const u of updates) {
      stmt.run([u.newPrice, u.dbItemId]);
    }
    stmt.free();
    db.run('COMMIT');
  } catch (e) {
    try { db.run('ROLLBACK'); } catch (_) {}
    throw e;
  }
  return { updated: updates.length, skipped: previewRows.length - updates.length };
}

// Verified file-copy backup (mirrors the app's manual-backup approach).
// Returns the backup path. Throws if the copy is missing/empty/unreadable.
function backupDbFile(fs, path, dbPath, backupDir) {
  if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(backupDir, `samindra-pre-menu-price-${ts}.db`);
  const tmp = dest + '.tmp';
  fs.copyFileSync(dbPath, tmp);
  fs.renameSync(tmp, dest);
  const stat = fs.statSync(dest);
  if (!stat || stat.size === 0) throw new Error('Backup verification failed: ' + dest);
  // readability check — must be a SQLite file
  const fd = fs.openSync(dest, 'r');
  const head = Buffer.alloc(16);
  fs.readSync(fd, head, 0, 16, 0);
  fs.closeSync(fd);
  if (head.toString('utf8', 0, 15) !== 'SQLite format 3') {
    throw new Error('Backup is not a valid SQLite file: ' + dest);
  }
  return dest;
}

module.exports = { norm, validatePrice, buildDbIndex, classify, preview, apply, backupDbFile };
