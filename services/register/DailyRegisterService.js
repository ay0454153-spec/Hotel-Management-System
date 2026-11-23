// services/register/DailyRegisterService.js
// Daily Bar Register — physical stock & sales day book.
//
// One row per approved liquor SKU per business date:
//   Opening | Received | Closing | Sold | Amount | Rate | Physical | Variance
//
// PHYSICAL TRUTH, NOT EXCISE TRUTH. This is the internal ops book: NTP/exempt
// stock and NTP-sourced sales count, because the shelf doesn't care about
// pools. The Excise Register (services/excise) stays the statutory-filtered
// document. We reuse buildExciseDataset ONLY for movement classification
// (reversal-pair exclusion, kind tagging) and closingAt for backward physical
// replay — the exempt/exempt_out fields on movements are deliberately ignored.
//
// Stock columns are whole-bottle by movement date (client convention: an open
// bottle counts as 1). Amount is billed value allocated by movement-date share
// of each bill line — a pour at 23:58 counts on that date even if paid later.
//
// Lifecycle per date: draft → verified → closed → (stale | reopened→stale).
// Verification fingerprint (FNV-1a over every movement row for catalogue items
// + each item's current_stock) detects any data change after verify/close.
const excise = require('../excise/ExciseReportService');
const { ALT_REASON } = require('../../electron/utils/ledger');

const EPS = 0.0005;
const VALID_DATE = /^\d{4}-\d{2}-\d{2}$/;

// Bar-category ordering — how the counter is actually organized.
const CATEGORY_ORDER = [
  'whisky', 'scotch', 'vodka', 'rum', 'gin', 'brandy',
  'wine', 'wines', 'strong beer', 'mild beer', 'beer', 'breezer', 'liqueur',
];
const categoryKeyOf = (cat) => String(cat || '').trim().toLowerCase() || 'other';
const categoryRank = (key) => {
  const i = CATEGORY_ORDER.indexOf(key);
  return i >= 0 ? i : CATEGORY_ORDER.length;
};
const categoryLabel = (key) =>
  key === 'other' ? 'Other' : key.replace(/\b\w/g, (c) => c.toUpperCase());

// ---------------------------------------------------------------------------
// sql.js helpers — ALWAYS step() before getAsObject() ({} bug class), and
// never bind undefined.
// ---------------------------------------------------------------------------
function all(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}
function one(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const row = stmt.step() ? stmt.getAsObject() : null;
  stmt.free();
  return row;
}
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

function hasColumn(db, table, col) {
  return all(db, `SELECT name FROM pragma_table_info('${table}')`).some((r) => r.name === col);
}
function hasTable(db, name) {
  return !!one(db, `SELECT name FROM sqlite_master WHERE type='table' AND name=?`, [name]);
}
// SELECT list with NULL placeholders for columns a schema doesn't have —
// keeps queries legal on minimal/test schemas.
function colList(db, table, cols) {
  return cols.map((c) => (hasColumn(db, table, c) ? `i.${c}` : `NULL AS ${c}`)).join(', ');
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// 32-bit FNV-1a — cheap, deterministic, plenty for change detection.
function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return ('0000000' + h.toString(16)).slice(-8);
}

// ---------------------------------------------------------------------------
// Physical math (private — the exported excise variants subtract exempt pools)
// ---------------------------------------------------------------------------
function wholeBottles(v, pending) {
  const n = Number(v) || 0;
  const w = n >= 0 ? Math.ceil(n - 1e-9) : -Math.ceil(-n - 1e-9);
  return w < 0 ? w : Math.max(w, pending > 0.0005 ? 1 : 0);
}

// Cumulative sold ml up to date — FULL quantity (exempt_out NOT subtracted).
// stock_zero_reset wipes the pour baseline, same as the excise ledger.
function cumSaleMlPhysical(movs, sizeMl, date) {
  let ml = 0;
  for (const m of movs) {
    if (m.move_date > date) break;
    if (m.kind === 'sale' || m.kind === 'opening_pour') {
      ml += Math.round(m.quantity * sizeMl);
    } else if (m.kind === 'sale_return') {
      // Returns/shift-backs restore the pour baseline — same rule the
      // excise cumSaleMl applies, without it Sold stays phantom-high.
      ml -= Math.round(m.quantity * sizeMl);
    } else if (m.kind === 'adjustment'
      && (m.reason || '').toString().trim().toLowerCase() === 'stock_zero_reset') {
      ml = 0;
    }
  }
  return ml;
}

// Day buckets in physical units — receipts count ALL 'in' movements.
function physicalBuckets(dayMovs) {
  const b = {
    receipts: 0, received_tp: 0, received_direct: 0,
    sales_raw: 0, breakage: 0, other_out: 0,
    counter_in: 0, counter_out_ret: 0, pull_count: 0,
    transfer_count: 0, adjustment_count: 0,
  };
  for (const m of dayMovs) {
    if (m.kind === 'receipt') {
      b.receipts += m.quantity;
      if (m.reference_type === 'purchase' && !m.exempt) b.received_tp += m.quantity;
      else b.received_direct += m.quantity;
    } else if (m.kind === 'sale') {
      b.sales_raw += m.quantity;
    } else if (m.kind === 'breakage') {
      b.breakage += m.quantity;
    } else if (m.kind === 'other_out') {
      b.other_out += m.quantity;
    } else if (m.kind === 'transfer') {
      b.transfer_count += 1;
      if (m.movement_type === 'issue_to_counter') {
        b.counter_in += m.quantity;
        b.pull_count += 1;
      } else if (m.movement_type === 'return_to_store') {
        b.counter_out_ret += m.quantity;
      }
    } else if (m.kind === 'adjustment') {
      b.adjustment_count += 1;
    }
  }
  return b;
}

// Counter/godown levels at a date — backward replay from the LIVE bucket
// columns, same trick closingAt uses for premises stock.
//   'in'                credits the godown   → store +=
//   'issue_to_counter'  store→counter        → store -=, counter +=
//   'return_to_store'   counter→store        → counter -=, store +=
//   'out'               debits the counter first — the app's own attribution
//                       (liquor outs are counter pours; manual outs clamp
//                       counter-first in inventory:adjust)
// 'adjustment'/'opening_pour' are bucketless — the replay can't decompose
// them, so est=true flags rows whose levels pass over one. Reversal pairs
// are already excluded upstream, so a reversed pull nets to zero.
function bucketAt(item, movs, target, estBase) {
  let c = Number(item.counter_stock) || 0;
  let s = Number(item.store_stock) || 0;
  let est = !estBase;
  for (let i = movs.length - 1; i >= 0; i--) {
    const m = movs[i];
    if (m.move_date <= target) continue;
    const q = Number(m.quantity) || 0;
    if (m.movement_type === 'issue_to_counter') { c -= q; s += q; }
    else if (m.movement_type === 'return_to_store') { c += q; s -= q; }
    else if (m.movement_type === 'in') {
      // Sales-return restore lands on the COUNTER for liquor
      // (StockService.addToCounter — the pour came back to where it left),
      // plain receipts still credit the godown.
      if (m.reference_type === 'sales_return') c -= q;
      else s -= q;
    }
    else if (m.movement_type === 'out') { c += q; }
    else est = true;
    // A past bucket level below zero means either live stock is negative or
    // the bucket attribution above was wrong for a movement (e.g. an 'out'
    // that actually drew from the godown) — either way, don't trust it.
    if (c < -EPS || s < -EPS) est = true;
  }
  return { c, s, est };
}

// ---------------------------------------------------------------------------
// Count grammar — '9' | '9+420' | '2c' | '2c+3' | '2c+3+400'
// (bottles + open-bottle ml, cases × case_size). Single source of truth —
// the screen imports this too.
// ---------------------------------------------------------------------------
function parseCountInput(raw, bottleSizeMl, caseSize) {
  const s = String(raw == null ? '' : raw).trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return { ok: false, empty: true };
  const size = Number(bottleSizeMl) || 1;
  const parts = s.split('+');
  if (parts.length > 3) return { ok: false };
  const hasCase = parts[0].endsWith('c');
  let full = 0, openMl = 0, openSet = false;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const isCase = p.endsWith('c');
    const numStr = isCase ? p.slice(0, -1) : p;
    if (!/^\d+(\.\d+)?$/.test(numStr)) return { ok: false };
    const num = parseFloat(numStr);
    if (isCase) {
      if (i !== 0 || !(Number(caseSize) > 0)) return { ok: false };
      full += num * (Number(caseSize) || 0);
    } else if ((hasCase ? i === 1 : i === 0)) {
      full += num; // bottles
    } else {
      // Second ml part ('2+3+400') would silently overwrite — reject it.
      if (openSet || num >= size) return { ok: false };
      openMl = num;
      openSet = true;
    }
  }
  return { ok: true, full, openMl, total: full + openMl / size };
}

function formatCountSplit(total, bottleSizeMl) {
  const size = Number(bottleSizeMl) || 1;
  const n = Number(total) || 0;
  const full = Math.floor(n + 1e-9);
  const openMl = Math.round((n - full) * size);
  return { full, openMl };
}

// ---------------------------------------------------------------------------
// Fingerprint — every movement row (incl. reversal pairs) for catalogue items
// + each item's current_stock. Any insert/relink/reason edit/stock set flips it.
// ---------------------------------------------------------------------------
function fingerprintDataset(ds, itemIds, itemMap) {
  const set = new Set(itemIds);
  const rows = [];
  for (const m of [...ds.movements, ...ds.excluded]) {
    if (!set.has(m.inventory_item_id)) continue;
    rows.push([m.id, `${m.id}|${m.inventory_item_id}|${m.movement_type}|${m.quantity}`
      + `|${m.reference_type || ''}|${m.reference_id == null ? '' : m.reference_id}`
      + `|${m.bill_item_id == null ? '' : m.bill_item_id}|${m.is_reversal || 0}`
      + `|${m.related_movement_id == null ? '' : m.related_movement_id}`
      + `|${m.reason || ''}|${m.move_date}`]);
  }
  rows.sort((a, b) => a[0] - b[0]);
  const stocks = [...set].map((id) => `${id}:${itemMap.get(id) ? itemMap.get(id).current_stock : ''}`).sort();
  return fnv1a(rows.map((r) => r[1]).join(';') + '|' + stocks.join(';'));
}

// ---------------------------------------------------------------------------
// Catalogue
// ---------------------------------------------------------------------------
const SELLABLE_WHERE = 'i.is_liquor = 1 AND COALESCE(i.is_parent_brand, 0) = 0';

function suggestCatalog(db) {
  const hasMenuLink = hasTable(db, 'menu_items') && hasColumn(db, 'menu_items', 'inventory_item_id');
  const sealedSql = hasMenuLink
    ? `(SELECT COUNT(*) FROM menu_items mi WHERE mi.inventory_item_id = i.id AND mi.peg_size_ml IS NULL)`
    : '0';
  const anySql = hasMenuLink
    ? `(SELECT COUNT(*) FROM menu_items mi WHERE mi.inventory_item_id = i.id)`
    : '0';
  const items = all(db, `
    SELECT i.id AS item_id, ${colList(db, 'inventory_items',
      ['name', 'display_name', 'category', 'bottle_size_ml', 'mrp', 'excise_class', 'current_stock', 'store_stock', 'counter_stock', 'case_size'])},
      ${sealedSql} AS sealed_menu_rows, ${anySql} AS any_menu_rows,
      (SELECT COUNT(*) FROM stock_movements sm WHERE sm.inventory_item_id = i.id) AS movement_count,
      d.id AS catalogue_row_id
    FROM inventory_items i
    LEFT JOIN daily_register_items d ON d.inventory_item_id = i.id
    WHERE ${SELLABLE_WHERE}
    ORDER BY i.name
  `);
  for (const it of items) {
    it.legal_name = it.name;
    it.name = (it.display_name || '').trim() || it.name;
    it.in_catalogue = it.catalogue_row_id != null;
    // Deepali has zero sealed menu rows — fall back to any linked menu row,
    // stock, or movement history so pre-tick still finds the working set.
    it.preselected = !!(it.in_catalogue || it.sealed_menu_rows > 0 || it.any_menu_rows > 0
      || Math.abs(Number(it.current_stock) || 0) > EPS || it.movement_count > 0);
  }
  return { success: true, items };
}

function getCatalog(db) {
  const rows = all(db, `
    SELECT d.id AS catalogue_id, d.sort_order, d.active, d.inventory_item_id AS item_id,
      ${colList(db, 'inventory_items',
        ['name', 'display_name', 'category', 'bottle_size_ml', 'mrp', 'excise_class',
         'current_stock', 'store_stock', 'counter_stock',
         'is_liquor', 'is_parent_brand', 'case_size', 'conversion_qty'])}
    FROM daily_register_items d
    LEFT JOIN inventory_items i ON i.id = d.inventory_item_id
    ORDER BY d.active DESC, (i.counter_sort IS NULL OR i.counter_sort = 0), i.counter_sort, d.sort_order, i.name
  `);
  for (const r of rows) {
    r.legal_name = r.name || '(deleted item)';
    r.name = r.item_id == null ? r.legal_name : ((r.display_name || '').trim() || r.name);
    r.issues = [];
    if (r.item_id == null) r.issues.push('missing_item');
    else if (!r.is_liquor) r.issues.push('not_liquor');
    else if (r.is_parent_brand) r.issues.push('parent_shell');
    else if (!(Number(r.bottle_size_ml) > 0)) r.issues.push('no_size');
  }
  const expected = one(db, "SELECT value FROM settings WHERE key='daily_register_expected_count'");
  const expectedCount = expected ? parseInt(expected.value, 10) || null : null;
  const activeCount = rows.filter((r) => r.active === 1).length;
  return {
    success: true,
    configured: activeCount > 0,
    count: activeCount,
    expected_count: expectedCount,
    count_mismatch: expectedCount != null && expectedCount !== activeCount,
    items: rows,
  };
}

function saveCatalog(db, { itemIds, expectedCount, userId } = {}) {
  if (!Array.isArray(itemIds) || itemIds.length === 0) {
    return { success: false, errors: ['Pick at least one product for the register'] };
  }
  const errors = [];
  const seen = new Set();
  for (const id of itemIds) {
    if (seen.has(id)) { errors.push(`Duplicate item ${id}`); continue; }
    seen.add(id);
    const it = one(db, `SELECT id, is_liquor, ${hasColumn(db, 'inventory_items', 'is_parent_brand') ? 'is_parent_brand' : '0 AS is_parent_brand'} FROM inventory_items WHERE id = ?`, [id]);
    if (!it) { errors.push(`Item ${id} not found`); continue; }
    if (!it.is_liquor) errors.push(`"${it.id}" is not a bar item`);
    if (it.is_parent_brand) errors.push(`"${it.id}" is a parent-brand shell (no stock)`);
  }
  if (errors.length) return { success: false, errors };

  db.run('BEGIN IMMEDIATE');
  try {
    db.run('DELETE FROM daily_register_items');
    // sort_order = counter_sort when the item has one — the register then
    // shows the client's brand sequence; unordered items keep save order.
    const csStmt = hasColumn(db, 'inventory_items', 'counter_sort')
      ? db.prepare('SELECT counter_sort FROM inventory_items WHERE id = ?') : null;
    const sortFor = (id, i) => {
      if (csStmt) {
        csStmt.bind([id]);
        const v = csStmt.step() ? csStmt.getAsObject().counter_sort : null;
        csStmt.reset();
        if (v != null && v !== 0) return v;
      }
      return 100000 + i;
    };
    const ins = db.prepare(`INSERT INTO daily_register_items
      (inventory_item_id, sort_order, active, created_by) VALUES (?, ?, 1, ?)`);
    itemIds.forEach((id, i) => ins.run([id, sortFor(id, i), userId || null]));
    ins.free();
    if (csStmt) csStmt.free();
    if (expectedCount != null) {
      db.run(`INSERT OR REPLACE INTO settings (key, value, updated_at)
              VALUES ('daily_register_expected_count', ?, datetime('now','localtime'))`,
        [String(parseInt(expectedCount, 10) || 0)]);
    }
    db.run('COMMIT');
  } catch (e) {
    db.run('ROLLBACK');
    return { success: false, errors: [e.message] };
  }
  return { success: true, count: itemIds.length };
}

// Single-item add — the quick "+ Item" path while counting. saveCatalog is a
// full replace (too heavy for one-off adds); this only appends one row or
// re-activates a dormant one.
function addCatalogItem(db, { itemId, userId } = {}) {
  const id = Number(itemId);
  if (!Number.isFinite(id) || id <= 0) return { success: false, errors: ['Bad item'] };
  const it = one(db, `SELECT id, name, is_liquor, ${hasColumn(db, 'inventory_items', 'is_parent_brand') ? 'is_parent_brand' : '0 AS is_parent_brand'} FROM inventory_items WHERE id = ?`, [id]);
  if (!it) return { success: false, errors: ['Item not found'] };
  if (!it.is_liquor) return { success: false, errors: [`"${it.name}" is not a bar item`] };
  if (it.is_parent_brand) return { success: false, errors: [`"${it.name}" is a parent-brand shell (no stock)`] };
  const existing = one(db,
    'SELECT inventory_item_id, active FROM daily_register_items WHERE inventory_item_id = ?', [id]);
  if (existing && Number(existing.active) === 1) return { success: true, already: true };
  try {
    if (existing) {
      db.run('UPDATE daily_register_items SET active = 1 WHERE inventory_item_id = ?', [id]);
    } else {
      // Same ordering rule as saveCatalog — counter_sort first, else tail.
      let sort = null;
      if (hasColumn(db, 'inventory_items', 'counter_sort')) {
        const r = one(db, 'SELECT counter_sort FROM inventory_items WHERE id = ?', [id]);
        sort = r && Number(r.counter_sort) !== 0 ? Number(r.counter_sort) : null;
      }
      if (sort == null) {
        const mx = one(db, 'SELECT MAX(sort_order) m FROM daily_register_items');
        sort = 100000 + (Number(mx?.m) || 0) + 1;
      }
      db.run(`INSERT INTO daily_register_items
        (inventory_item_id, sort_order, active, created_by) VALUES (?, ?, 1, ?)`,
        [id, sort, userId || null]);
    }
  } catch (e) {
    return { success: false, errors: [e.message] };
  }
  return { success: true };
}

// ---------------------------------------------------------------------------
// Bill-money join — amount/rates per catalogue item for one date.
// ---------------------------------------------------------------------------
function moneyByItem(db, date, itemIds) {
  const out = new Map();
  if (!itemIds.length || !hasTable(db, 'bill_items')) return out;
  const hasVoided = hasColumn(db, 'bills', 'is_voided');
  const placeholders = itemIds.map(() => '?').join(',');
  const lines = all(db, `
    SELECT sm.id AS movement_id, sm.bill_item_id, sm.inventory_item_id, sm.quantity,
           date(sm.created_at) AS move_date, bi.unit_price, bi.line_total, bi.quantity AS bi_qty, bi.peg_size_ml,
           b.id AS bill_id, b.bill_number, ${hasVoided ? 'b.is_voided' : '0 AS is_voided'}
    FROM stock_movements sm
    JOIN bill_items bi ON sm.bill_item_id = bi.id
    LEFT JOIN bills b ON bi.bill_id = b.id
    WHERE sm.movement_type = 'out' AND sm.bill_item_id IS NOT NULL
      AND sm.inventory_item_id IN (${placeholders})
  `, itemIds);
  // Midnight-split denominator: total movement qty per bill_item over ALL dates.
  const biIds = [...new Set(lines.map((l) => l.bill_item_id))];
  const denom = new Map();
  if (biIds.length) {
    const ph = biIds.map(() => '?').join(',');
    for (const r of all(db, `SELECT bill_item_id, SUM(quantity) t FROM stock_movements
                             WHERE bill_item_id IN (${ph}) GROUP BY bill_item_id`, biIds)) {
      denom.set(r.bill_item_id, Number(r.t) || 0);
    }
  }
  // Per-line exempt-pool attribution — same replay the registers/bills use.
  // A line's money splits TP/NTP by its sourced-quantity fraction, applied
  // uniformly to every movement share of that line.
  let linePools = null;
  try { linePools = excise.getSaleLinePools(db); } catch (_) { linePools = null; }
  for (const l of lines) {
    const d = denom.get(l.bill_item_id) || 0;
    if (!(d > 0)) continue;
    const share = l.quantity / d;
    const e = out.get(l.inventory_item_id) || {
      amount: 0, tp_amount: 0, ntp_amount: 0, rateMap: new Map(), billIds: new Set(), voided: 0, pegged: false,
    };
    if (Number(l.is_voided)) {
      if (l.move_date === date) e.voided += 1;
    } else {
      const units = (Number(l.bi_qty) || 0) * share;
      const amount = (Number(l.line_total) || 0) * share;
      if (l.move_date === date) {
        e.amount += amount;
        let ntpFrac = 0;
        const lp = linePools && linePools.get(l.bill_item_id);
        if (lp && Number(lp.qty) > EPS) {
          ntpFrac = Math.min(Math.max((Number(lp.ntp) || 0) / Number(lp.qty), 0), 1);
        }
        e.ntp_amount += amount * ntpFrac;
        e.tp_amount += amount * (1 - ntpFrac);
        if (l.bill_id != null) e.billIds.add(l.bill_id);
        const key = `${Number(l.unit_price) || 0}|${l.peg_size_ml == null ? 'bottle' : l.peg_size_ml}`;
        const r = e.rateMap.get(key) || {
          rate: Number(l.unit_price) || 0,
          unit: l.peg_size_ml == null ? 'bottle' : `${l.peg_size_ml}ml`,
          units: 0, amount: 0, lines: 0,
        };
        r.units += units; r.amount += amount; r.lines += 1;
        e.rateMap.set(key, r);
        if (l.peg_size_ml != null) e.pegged = true;
      }
    }
    out.set(l.inventory_item_id, e);
  }
  return out;
}

// ---------------------------------------------------------------------------
// getReport — the whole day matrix + lifecycle state.
// ---------------------------------------------------------------------------
function buildDayReport(db, date) {
  const cat = getCatalog(db);
  if (!cat.configured) {
    const suggested = all(db, `SELECT COUNT(*) AS c FROM inventory_items i WHERE ${SELLABLE_WHERE}`)[0];
    return {
      status: 'setup_required',
      date,
      suggested_count: suggested ? suggested.c : 0,
      catalogue_count: 0,
    };
  }
  const catalogue = cat.items.filter((r) => r.active === 1 && r.item_id != null);
  const itemIds = catalogue.map((c) => c.item_id);

  const ds = excise.buildExciseDataset(db);
  const before = excise.dayBefore(date);
  // House default sell order — same key the Bar Stock 'Sell first' toggle
  // writes; per-brand markers still override per movement timeline.
  const poolDef = (one(db, "SELECT value FROM settings WHERE key='pool_default_priority'") || {}).value === 'tp' ? 'tp' : 'ntp';
  const money = moneyByItem(db, date, itemIds);
  const excludedSet = new Set(ds.excluded.map((m) => m.id));
  let excludedToday = 0;

  // Schema without bucket columns keeps the book at 0s — everything est.
  const estBase = hasColumn(db, 'inventory_items', 'counter_stock')
    && hasColumn(db, 'inventory_items', 'store_stock');

  // Counter exempt (NTP) level at a date — ctrPoolAfter of the last
  // effective movement <= target; pre-movement stock counts as TP, same
  // convention as the premises pool seed.
  const ctrExemptAt = (movs, target) => {
    for (let i = movs.length - 1; i >= 0; i--) {
      if (movs[i].move_date <= target) return Number(movs[i].ctrPoolAfter) || 0;
    }
    return 0;
  };

  const rows = catalogue.map((c) => {
    const dsItem = ds.itemMap.get(c.item_id);
    const movs = ds.byItem.get(c.item_id) || [];
    const dayMovs = movs.filter((m) => m.move_date === date);
    excludedToday += dayMovs.length
      ? 0 : 0; // placeholder-free: counted from ds.excluded below
    const sizeMl = Number(c.bottle_size_ml) || (dsItem ? dsItem.bottle_size_ml : 0) || 1;
    const phys = physicalBuckets(dayMovs);

    const cumTo = cumSaleMlPhysical(movs, sizeMl, date);
    const cumBefore = cumSaleMlPhysical(movs, sizeMl, before);
    const pending = (cumTo % sizeMl) / sizeMl;
    const pendingBefore = (cumBefore % sizeMl) / sizeMl;

    const closingRaw = dsItem ? excise.closingAt(ds, dsItem, date) : Number(c.current_stock) || 0;
    const openingRaw = dsItem ? excise.closingAt(ds, dsItem, before) : closingRaw;
    const soldWhole = Math.floor(cumTo / sizeMl) - Math.floor(cumBefore / sizeMl);

    // Counter/godown books — same replay window as the premises numbers.
    const lvlClose = bucketAt(c, movs, date, estBase);
    const lvlOpen = bucketAt(c, movs, before, estBase);

    const m = money.get(c.item_id) || { amount: 0, tp_amount: 0, ntp_amount: 0, rateMap: new Map(), billIds: new Set(), voided: 0, pegged: false };
    const rates = [...m.rateMap.values()];
    const caseSize = Number(c.case_size) || 0;
    const recv = phys.receipts;
    const ver = one(db, `
      SELECT id, system_closing, physical_closing, variance, reason, status,
             correction_movement_id, verified_by, verified_at, approved_by, approved_at
      FROM daily_stock_verifications
      WHERE business_date = ? AND inventory_item_id = ?`, [date, c.item_id]);

    const catKey = categoryKeyOf(c.category);
    const soldPegged = m.pegged || (phys.sales_raw > 0 && Math.abs(phys.sales_raw - Math.round(phys.sales_raw)) > EPS);
    const issues = [];
    if (!c.is_liquor) issues.push('not_liquor');
    if (c.is_parent_brand) issues.push('parent_shell');
    if (!(Number(c.bottle_size_ml) > 0)) issues.push('no_size');

    // TP/NTP pool split — same replay as excise.exemptOnHand: poolAfter of
    // the last movement <= date, capped at physical closing (negative pools
    // stay negative — client rule). Priority = latest pool marker on or
    // before the date, default 'ntp'. Per-pool day splits use m.exempt_out —
    // the exact NTP portion the replay attributed to each 'out' movement.
    let ntpPoolRaw = 0;
    let ntpOpenRaw = 0;
    let sellPri = poolDef;
    for (const mv of movs) {
      if (mv.move_date > date) break;
      if (mv.poolAfter != null) {
        ntpPoolRaw = mv.poolAfter;
        if (mv.move_date <= before) ntpOpenRaw = mv.poolAfter;
      }
      const rsn = (mv.reason || '').toString().trim().toLowerCase();
      if (rsn === 'pool_tp_first') sellPri = 'tp';
      else if (rsn === 'pool_ntp_first') sellPri = 'ntp';
    }
    const ntpPool = Math.min(ntpPoolRaw, Math.max(0, closingRaw));
    // Negative pools are a real data flag (kept visible) — tp clamps against
    // them so it can never exceed physical stock. Same rule as getStockPools.
    const tpPool = Math.max(0, closingRaw - Math.max(0, ntpPool));
    const ntpOpen = Math.min(ntpOpenRaw, Math.max(0, openingRaw));
    const tpOpen = Math.max(0, openingRaw - Math.max(0, ntpOpen));
    // Day outs by pool — NTP portion is m.exempt_out; the remainder is TP.
    let ntpSoldRaw = 0;
    let ntpOutRaw = 0;
    for (const mv of dayMovs) {
      const eo = Number(mv.exempt_out) || 0;
      if (mv.kind === 'sale') ntpSoldRaw += eo;
      else if (mv.kind === 'breakage' || mv.kind === 'other_out') ntpOutRaw += eo;
    }
    const dayOutRaw = phys.breakage + phys.other_out;

    // Per-pool bucket split — the counter ledger tracks exempt at the
    // counter; godown exempt = premises exempt − counter exempt. Each
    // side clamps to its physical bucket so a drifted ledger can't show
    // more pool stock in a bucket than bottles physically there.
    const ntpCop = Math.min(Math.max(0, ctrExemptAt(movs, before)), Math.max(0, lvlOpen.c));
    const ntpCopNow = Math.min(Math.max(0, ctrExemptAt(movs, date)), Math.max(0, lvlClose.c));
    const ntpGod = Math.min(Math.max(0, ntpOpen - ntpCop), Math.max(0, lvlOpen.s));
    const ntpGodNow = Math.min(Math.max(0, ntpPool - ntpCopNow), Math.max(0, lvlClose.s));
    const ntpG2c = dayMovs.reduce((s, mv) => s + (Number(mv.pull_exempt) || 0), 0);

    return {
      item_id: c.item_id,
      name: (c.display_name || '').trim() || c.name,
      legal_name: c.name,
      category: c.category || 'Other',
      category_key: catKey,
      bottle_size_ml: Number(c.bottle_size_ml) || null,
      mrp: c.mrp,
      excise_class: c.excise_class,
      case_size: caseSize || null,
      opening: wholeBottles(openingRaw, pendingBefore),
      opening_raw: round3(openingRaw),
      // Counter book — bottles pulled from godown today minus returns,
      // sales + breakage + other outs. Open bottle lives at the counter,
      // so the same wholeBottles convention applies.
      c_open: wholeBottles(lvlOpen.c, pendingBefore),
      c_open_raw: round3(lvlOpen.c),
      c_in: round3(phys.counter_in),
      c_pulls: phys.pull_count,
      c_ret: round3(phys.counter_out_ret),
      c_close: wholeBottles(lvlClose.c, pending),
      c_close_raw: round3(lvlClose.c),
      // Godown book — purchases + direct stock-sets in, pulls out, returns in.
      s_open: round3(lvlOpen.s),
      s_in: round3(phys.receipts),
      s_close: round3(lvlClose.s),
      levels_estimated: lvlClose.est || lvlOpen.est,
      received: round3(recv),
      received_tp: round3(phys.received_tp),
      received_direct: round3(phys.received_direct),
      received_cases: caseSize > 0 && recv > EPS
        ? `${Math.floor(recv / caseSize + 1e-9)}c + ${round3(recv % caseSize)}` : '',
      closing: wholeBottles(closingRaw, pending),
      closing_raw: round3(closingRaw),
      sold: soldWhole,
      sold_raw: round3(phys.sales_raw),
      poured_ml: soldPegged ? Math.round(phys.sales_raw * sizeMl) : 0,
      pending_fraction: pending,
      open_ml_est: Math.round(pending * sizeMl),
      sealed_only: phys.sales_raw > EPS && !m.pegged
        && Math.abs(phys.sales_raw - Math.round(phys.sales_raw)) < EPS && pending < EPS,
      breakage: round3(phys.breakage),
      other_out: round3(phys.other_out),
      adjustment_count: phys.adjustment_count,
      rates,
      rate_mode: rates.length === 0 ? 'none' : rates.length === 1 ? 'single' : 'multiple',
      amount: round3(m.amount),
      tp_amount: round3(m.tp_amount),
      ntp_amount: round3(m.ntp_amount),
      bill_count: m.billIds.size,
      unlinked_sales: round3(
        dayMovs.filter((x) => x.kind === 'sale' && x.bill_item_id == null)
          .reduce((s, x) => s + x.quantity, 0)),
      voided_movements: m.voided,
      verification: ver || null,
      issues,
      has_movements: movs.length > 0,
      // TP/NTP pool split at end of report date (display-only — never feeds
      // fingerprint, verification or any stock math).
      tp_pool: round3(tpPool),
      ntp_pool: round3(ntpPool),
      sell_priority: sellPri,
      // Per-pool day splits — strict separation for the TP/NTP views.
      // tp_* = premises total − ntp_* (everything non-exempt is excise-tracked).
      tp_open: round3(tpOpen),
      ntp_open: round3(ntpOpen),
      tp_recv: round3(phys.received_tp),
      ntp_recv: round3(phys.received_direct),
      tp_sold: round3(phys.sales_raw - ntpSoldRaw),
      ntp_sold: round3(ntpSoldRaw),
      tp_out: round3(dayOutRaw - ntpOutRaw),
      ntp_out: round3(ntpOutRaw),
      // Per-pool journey — counter opening, godown opening, pulls and the
      // 'now' (close) levels the Cop/God cells print underneath. TP is
      // always the bucket remainder: tp_* = bucket total − ntp_*.
      tp_cop: round3(lvlOpen.c - ntpCop),
      ntp_cop: round3(ntpCop),
      tp_god: round3(lvlOpen.s - ntpGod),
      ntp_god: round3(ntpGod),
      tp_g2c: round3(phys.counter_in - ntpG2c),
      ntp_g2c: round3(ntpG2c),
      tp_copnow: round3(lvlClose.c - ntpCopNow),
      ntp_copnow: round3(ntpCopNow),
      tp_godnow: round3(lvlClose.s - ntpGodNow),
      ntp_godnow: round3(ntpGodNow),
    };
  });

  // Sort: category order → catalogue sort_order/name.
  const orderMap = new Map(catalogue.map((c, i) => [c.item_id, i]));
  rows.sort((a, b) =>
    (categoryRank(a.category_key) - categoryRank(b.category_key))
    || ((orderMap.get(a.item_id) || 0) - (orderMap.get(b.item_id) || 0)));

  // Category sections + subtotals.
  const sections = [];
  const secMap = new Map();
  for (const r of rows) {
    let s = secMap.get(r.category_key);
    if (!s) {
      s = { key: r.category_key, label: categoryLabel(r.category_key), count: 0,
            subtotal: { opening: 0, received: 0, sold: 0, closing: 0, amount: 0 } };
      secMap.set(r.category_key, s);
      sections.push(s);
    }
    s.count += 1;
    s.subtotal.opening += r.opening;
    s.subtotal.received += r.received;
    s.subtotal.sold += r.sold;
    s.subtotal.closing += r.closing;
    s.subtotal.amount += r.amount;
  }
  for (const s of sections) {
    s.subtotal.opening = round3(s.subtotal.opening);
    s.subtotal.received = round3(s.subtotal.received);
    s.subtotal.amount = round3(s.subtotal.amount);
  }

  // Verifications already on file.
  const vers = all(db, `
    SELECT inventory_item_id, status, physical_closing, business_date
    FROM daily_stock_verifications WHERE business_date = ?`, [date]);
  const vsum = {
    total: rows.length, entered: vers.length,
    verified: vers.filter((v) => v.status === 'verified').length,
    corrected: vers.filter((v) => v.status === 'corrected').length,
    pending: vers.filter((v) => v.status === 'draft').length,
    variance_count: 0,
  };
  vsum.variance_count = rows.filter((r) =>
    r.verification && Math.abs(r.verification.variance) >= EPS).length;

  // Warnings.
  const catalogueIssues = cat.items
    .filter((r) => r.issues.length)
    .map((r) => ({ item_id: r.item_id, name: r.name, types: r.issues }));
  const unlinked = rows.filter((r) => r.unlinked_sales > EPS)
    .map((r) => ({ item_id: r.item_id, name: r.name, qty_btl: r.unlinked_sales }));
  const voidedCount = rows.reduce((s, r) => s + r.voided_movements, 0);
  const adjCount = rows.reduce((s, r) => s + r.adjustment_count, 0);
  const otherOuts = rows.filter((r) => r.other_out > EPS)
    .map((r) => ({ item_id: r.item_id, name: r.name, qty: r.other_out }));
  excludedToday = ds.excluded.filter((m) =>
    itemIds.includes(m.inventory_item_id) && m.move_date === date).length;

  // Opening vs last verified physical — the drift the register exists to catch.
  const prevPhys = all(db, `
    SELECT inventory_item_id, physical_closing, business_date FROM daily_stock_verifications v
    WHERE business_date < ? AND status IN ('verified','corrected')
      AND inventory_item_id IN (${itemIds.map(() => '?').join(',')})
    ORDER BY business_date DESC`, [date, ...itemIds]);
  const lastPhys = new Map();
  for (const p of prevPhys) if (!lastPhys.has(p.inventory_item_id)) lastPhys.set(p.inventory_item_id, p);
  const openingMismatches = rows
    .filter((r) => lastPhys.has(r.item_id)
      && Math.abs(lastPhys.get(r.item_id).physical_closing - r.opening_raw) > EPS)
    .map((r) => ({
      item_id: r.item_id, name: r.name,
      computed_opening: r.opening_raw,
      last_physical_closing: lastPhys.get(r.item_id).physical_closing,
      verified_date: lastPhys.get(r.item_id).business_date,
    }));

  const hash = fingerprintDataset(ds, itemIds, ds.itemMap);
  const report = one(db, `SELECT * FROM daily_register_reports WHERE business_date = ?`, [date]);
  const totals = {
    opening: rows.reduce((s, r) => s + r.opening, 0),
    received: round3(rows.reduce((s, r) => s + r.received, 0)),
    sold: rows.reduce((s, r) => s + r.sold, 0),
    closing: rows.reduce((s, r) => s + r.closing, 0),
    amount: round3(rows.reduce((s, r) => s + r.amount, 0)),
    tp_amount: round3(rows.reduce((s, r) => s + (Number(r.tp_amount) || 0), 0)),
    ntp_amount: round3(rows.reduce((s, r) => s + (Number(r.ntp_amount) || 0), 0)),
    variance: round3(rows.reduce((s, r) => s + (r.verification ? r.verification.variance : 0), 0)),
  };

  // Bills the register attributes to this date — the union of bill ids seen
  // by moneyByItem, valued at the same billed amount the Sales Amount card shows.
  const dayBillIds = new Set();
  for (const m of money.values()) for (const b of m.billIds) dayBillIds.add(b);
  const register_bills = { count: dayBillIds.size, amount: totals.amount };

  // Latest earlier register day that was never closed — a report row that
  // isn't 'closed', or a movement day with no closed report at all. Bounded
  // 45 days back so pre-adoption history can't surface as debt forever.
  let prev_unclosed = null;
  if (hasTable(db, 'daily_register_reports') && itemIds.length) {
    const r = one(db, `
      SELECT MAX(d) AS d FROM (
        SELECT business_date AS d FROM daily_register_reports
          WHERE business_date < ? AND status != 'closed'
        UNION
        SELECT DISTINCT date(sm.created_at) AS d FROM stock_movements sm
          WHERE date(sm.created_at) < ? AND date(sm.created_at) >= date('now','localtime','-45 days')
            AND sm.inventory_item_id IN (${itemIds.map(() => '?').join(',')})
            AND date(sm.created_at) NOT IN (
              SELECT business_date FROM daily_register_reports WHERE status = 'closed')
      )`, [date, date, ...itemIds]);
    if (r && r.d) prev_unclosed = { date: r.d };
  }

  // Catalogue products with no priced, available menu row — they can't be
  // billed, so an unpriced count in the header is the hygiene nudge.
  const unpriced_count = itemIds.length && hasTable(db, 'menu_items')
    ? (one(db, `
        SELECT COUNT(*) AS c FROM inventory_items i
        WHERE i.id IN (${itemIds.map(() => '?').join(',')})
          AND NOT EXISTS (
            SELECT 1 FROM menu_items mi
            WHERE mi.inventory_item_id = i.id AND COALESCE(mi.price, 0) > 0 AND mi.is_available = 1
          )`, itemIds) || {}).c || 0
    : 0;

  return {
    status: 'ok',
    date,
    items: rows,
    sections,
    totals,
    warnings: {
      catalogue_issues: catalogueIssues,
      count_mismatch: cat.count_mismatch ? { expected: cat.expected_count, actual: cat.count } : null,
      unlinked_sales: unlinked,
      voided_bill_movements: voidedCount,
      opening_mismatches: openingMismatches,
      adjustments_on_day: adjCount,
      other_outs: otherOuts,
      excluded_movements: excludedToday,
      opening_pour_unsupported: true,
      uncounted: vsum.total - vsum.entered,
    },
    report_status: report ? report.status : 'draft',
    report_row: report || null,
    prev_unclosed,
    register_bills,
    unpriced_count,
    // Owner-only visibility mode — exports must not print NTP figures.
    hide_non_tp: (one(db, "SELECT value FROM settings WHERE key='hide_non_tp'") || {}).value === 'true',
    dataset_hash: hash,
    verification_summary: vsum,
    verified_by: report ? report.verified_by : null,
    verified_at: report ? report.verified_at : null,
    closed_by: report ? report.closed_by : null,
    closed_at: report ? report.closed_at : null,
    catalogue_count: cat.count,
    expected_count: cat.expected_count,
    count_mismatch: cat.count_mismatch,
    generated_at: new Date().toISOString(),
  };
}

function getReport(db, date) {
  if (!VALID_DATE.test(String(date || ''))) {
    return { status: 'error', error: 'Bad date — expected YYYY-MM-DD' };
  }
  const rep = buildDayReport(db, date);
  if (rep.status !== 'ok') return rep;
  // Lazy stale demotion — persisted so every window sees the same status.
  const r = rep.report_row;
  if (r && (r.status === 'verified' || r.status === 'closed') && r.dataset_hash !== rep.dataset_hash) {
    db.run(`UPDATE daily_register_reports SET status='stale', updated_at=datetime('now','localtime')
            WHERE business_date=?`, [date]);
    rep.report_status = 'stale';
    rep.stale = true;
  } else {
    rep.stale = rep.report_status === 'stale';
  }
  return rep;
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------
function systemClosingFor(db, date, itemId) {
  const ds = excise.buildExciseDataset(db);
  const it = ds.itemMap.get(itemId);
  if (!it) return null;
  return excise.closingAt(ds, it, date);
}

function savePhysical(db, { date, itemId, physical, reason, userId } = {}) {
  if (!VALID_DATE.test(String(date || ''))) return { success: false, error: 'Bad date' };
  const n = Number(physical);
  if (!Number.isFinite(n) || n < 0) return { success: false, error: 'Physical count must be a number ≥ 0' };
  const inCat = one(db, `SELECT id FROM daily_register_items
                         WHERE inventory_item_id = ? AND active = 1`, [itemId]);
  if (!inCat) return { success: false, error: 'Item is not in the register catalogue' };

  const system = systemClosingFor(db, date, itemId);
  if (system == null) return { success: false, error: 'Item not found' };
  const variance = round3(n - system);
  const existing = one(db, `SELECT id, status, physical_closing FROM daily_stock_verifications
                            WHERE business_date = ? AND inventory_item_id = ?`, [date, itemId]);
  let status = Math.abs(variance) < EPS ? 'verified' : 'draft';
  if (existing && existing.status === 'corrected'
      && Math.abs(existing.physical_closing - n) < EPS) {
    status = 'corrected'; // re-save of an applied fix — keep the trail
  }
  const now = "datetime('now','localtime')";
  if (existing) {
    db.run(`UPDATE daily_stock_verifications SET
      system_closing=?, physical_closing=?, variance=?, reason=?, status=?,
      verified_by=CASE WHEN ?='verified' THEN COALESCE(verified_by, ?) ELSE verified_by END,
      verified_at=CASE WHEN ?='verified' THEN COALESCE(verified_at, datetime('now','localtime')) ELSE verified_at END,
      updated_at=${now}
      WHERE id=?`,
      [round3(system), n, variance, String(reason || ''), status,
       status, userId || null, status, existing.id]);
  } else {
    db.run(`INSERT INTO daily_stock_verifications
      (business_date, inventory_item_id, system_closing, physical_closing, variance,
       reason, status, verified_by, verified_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,CASE WHEN ?='verified' THEN datetime('now','localtime') ELSE NULL END,${now})`,
      [date, itemId, round3(system), n, variance, String(reason || ''), status,
       status === 'verified' ? (userId || null) : null, status]);
  }
  return { success: true, system_closing: round3(system), physical_closing: n, variance, status };
}

// Bulk "count = system" — writes a verification row at the system closing for
// every catalogue item that has NO count yet on the date. Existing counts are
// never touched, so the rows a person actually counted keep their truth. Each
// row lands 'verified' (zero variance) and carries counted_by for the audit
// trail — the day-level verify still requires the operator's own click.
function countAllAsSystem(db, { date, userId } = {}) {
  if (!VALID_DATE.test(String(date || ''))) return { success: false, error: 'Bad date' };
  const cat = getCatalog(db);
  if (!cat.configured) return { success: false, error: 'Set up the register catalogue first' };
  const report = one(db, 'SELECT status FROM daily_register_reports WHERE business_date = ?', [date]);
  if (report && report.status === 'closed') {
    return { success: false, error: 'Day is closed — reopen it first (owner only)' };
  }
  const counted = new Set(
    all(db, 'SELECT inventory_item_id AS id FROM daily_stock_verifications WHERE business_date = ?', [date])
      .map((r) => r.id)
  );
  let n = 0;
  db.run('BEGIN IMMEDIATE');
  try {
    for (const item of cat.items) {
      if (counted.has(item.item_id)) continue;
      const res = savePhysical(db, {
        date, itemId: item.item_id,
        physical: systemClosingFor(db, date, item.item_id),
        userId,
      });
      if (res.success) n += 1;
    }
    db.run('COMMIT');
  } catch (e) {
    db.run('ROLLBACK');
    return { success: false, error: e.message };
  }
  return { success: true, count: n };
}

function applyCorrection(db, { date, itemId, idempotencyKey, userId } = {}) {
  if (!VALID_DATE.test(String(date || ''))) return { success: false, error: 'Bad date' };
  if (!idempotencyKey) return { success: false, error: 'Missing idempotency key' };
  const dup = one(db, `SELECT id, correction_movement_id FROM daily_stock_verifications
                       WHERE idempotency_key = ?`, [idempotencyKey]);
  if (dup) return { success: true, already_applied: true, movement_id: dup.correction_movement_id };

  const report = one(db, `SELECT status FROM daily_register_reports WHERE business_date = ?`, [date]);
  if (report && report.status === 'closed') {
    return { success: false, error: 'Day is closed — reopen it first (owner only)' };
  }
  const ver = one(db, `SELECT * FROM daily_stock_verifications
                       WHERE business_date = ? AND inventory_item_id = ?`, [date, itemId]);
  if (!ver) return { success: false, error: 'No count saved for this item on this date' };
  if (Math.abs(ver.variance) < EPS) return { success: false, error: 'No variance to correct' };
  if (!String(ver.reason || '').trim()) return { success: false, error: 'Variance needs a reason first' };

  const item = one(db, `SELECT id, ${colList(db, 'inventory_items', ['counter_stock'])}
                        FROM inventory_items i WHERE i.id = ?`, [itemId]);
  if (!item) return { success: false, error: 'Item not found' };
  const physical = Number(ver.physical_closing);
  const counter = Math.min(Number(item.counter_stock) || 0, physical); // counter can't exceed physical
  const store = Math.max(0, physical - counter);                        // store gets the remainder

  let movementId = null;
  db.run('BEGIN IMMEDIATE');
  try {
    const updCols = hasColumn(db, 'inventory_items', 'store_stock')
      ? `current_stock=?, counter_stock=?, store_stock=?`
      : `current_stock=?`;
    if (hasColumn(db, 'inventory_items', 'store_stock')) {
      db.run(`UPDATE inventory_items SET ${updCols}${hasColumn(db, 'inventory_items', 'updated_at') ? ', updated_at=datetime(\'now\',\'localtime\')' : ''} WHERE id=?`,
        [physical, counter, store, itemId]);
    } else {
      db.run(`UPDATE inventory_items SET ${updCols} WHERE id=?`, [physical, itemId]);
    }
    const ins = db.prepare(`INSERT INTO stock_movements
      (inventory_item_id, movement_type, quantity, reference_type, reference_id, reason, notes, created_by, created_at)
      VALUES (?, 'adjustment', ?, 'daily_register', ?, 'daily_register_correction', ?, ?, datetime('now','localtime'))`);
    ins.run([itemId, physical, ver.id,
      `Physical count ${physical} (sys ${ver.system_closing}) — ${String(ver.reason || '').slice(0, 120)}`,
      userId || null]);
    ins.free();
    movementId = db.exec('SELECT last_insert_rowid() AS id')[0].values[0][0];
    db.run(`UPDATE daily_stock_verifications SET
      status='corrected', correction_movement_id=?, approved_by=?, approved_at=datetime('now','localtime'),
      idempotency_key=?, updated_at=datetime('now','localtime')
      WHERE id=?`, [movementId, userId || null, idempotencyKey, ver.id]);
    db.run('COMMIT');
  } catch (e) {
    db.run('ROLLBACK');
    return { success: false, error: e.message };
  }
  return { success: true, movement_id: movementId, new_total: physical, variance: ver.variance };
}

// ---------------------------------------------------------------------------
// quickReceive — chalan just arrived: bottles straight into godown from the
// register row. pool 'tp' writes reference_type='purchase' so the excise
// replay counts it as TP-tracked stock (received_tp); pool 'ntp' writes
// 'daily_register' → exempt → NTP pool (received_direct). Movement-only by
// design — TP numbers/invoices belong in the Purchases screen.
// ---------------------------------------------------------------------------
function quickReceive(db, { itemId, qty, pool = 'ntp', tpNumber = '', tpDate = '', userId, note = '', date } = {}) {
  const id = Number(itemId);
  const q = Number(qty);
  if (!Number.isFinite(id) || id <= 0) return { success: false, error: 'Bad item' };
  if (!Number.isFinite(q) || q <= 0) return { success: false, error: 'Quantity must be > 0' };
  if (pool !== 'tp' && pool !== 'ntp') return { success: false, error: 'Pool must be tp or ntp' };
  // Acting from a past register day stamps the movement at noon that
  // day so the replay books it there, not today.
  const stamp = VALID_DATE.test(String(date || '')) && date < new Date().toISOString().slice(0, 10)
    ? `${date} 12:00:00` : null;
  const item = one(db, 'SELECT id FROM inventory_items WHERE id = ?', [id]);
  if (!item) return { success: false, error: 'Item not found' };
  if (!hasColumn(db, 'inventory_items', 'store_stock')) {
    return { success: false, error: 'Godown column missing on this schema' };
  }
  const refType = pool === 'tp' ? 'purchase' : 'daily_register';
  const reason = pool === 'tp' ? 'quick_receive_tp' : 'quick_receive_ntp';
  // TP metadata rides on the movement (migration v93) — the excise replay
  // coalesces sm.tp_number when no purchases row backs the reference.
  const hasTpNo = hasColumn(db, 'stock_movements', 'tp_number');
  const tpNo = pool === 'tp' ? String(tpNumber || '').trim().slice(0, 40) : '';
  const tpDt = pool === 'tp' ? String(tpDate || '').trim().slice(0, 20) : '';
  db.run('BEGIN IMMEDIATE');
  try {
    db.run(`UPDATE inventory_items SET store_stock = COALESCE(store_stock,0) + ?,
            current_stock = COALESCE(current_stock,0) + ?${hasColumn(db, 'inventory_items', 'updated_at') ? ", updated_at=datetime('now','localtime')" : ''} WHERE id = ?`,
      [q, q, id]);
    const stampSql = stamp ? '?' : "datetime('now','localtime')";
    const ins = hasTpNo
      ? db.prepare(`INSERT INTO stock_movements
        (inventory_item_id, movement_type, quantity, reference_type, reference_id, reason, notes, tp_number, tp_date, created_by, created_at)
        VALUES (?, 'in', ?, ?, NULL, ?, ?, ?, ?, ?, ${stampSql})`)
      : db.prepare(`INSERT INTO stock_movements
        (inventory_item_id, movement_type, quantity, reference_type, reference_id, reason, notes, created_by, created_at)
        VALUES (?, 'in', ?, ?, NULL, ?, ?, ?, ${stampSql})`);
    const stampArgs = stamp ? [stamp] : [];
    if (hasTpNo) ins.run([id, q, refType, reason, String(note || '').slice(0, 200), tpNo, tpDt, userId || null, ...stampArgs]);
    else ins.run([id, q, refType, reason, String(note || '').slice(0, 200), userId || null, ...stampArgs]);
    ins.free();
    const movementId = db.exec('SELECT last_insert_rowid() AS id')[0].values[0][0];
    db.run('COMMIT');
    return { success: true, movement_id: movementId, qty: q, pool };
  } catch (e) {
    db.run('ROLLBACK');
    return { success: false, error: e.message };
  }
}

// ---------------------------------------------------------------------------
// recordOut — non-sale outward write-off from the register row (breakage,
// leak, staff drink, sample…). Reasons matching the excise BREAKAGE set
// classify as 'breakage'; anything else is 'other_out' — the pool replay
// attributes the NTP portion automatically via exempt_out. Stock may go
// negative (client rule — a count correction never blocks).
// ---------------------------------------------------------------------------
function recordOut(db, { itemId, qty, reason = 'breakage', source = 'counter', userId, note = '', date } = {}) {
  const id = Number(itemId);
  const q = Number(qty);
  if (!Number.isFinite(id) || id <= 0) return { success: false, error: 'Bad item' };
  if (!Number.isFinite(q) || q <= 0) return { success: false, error: 'Quantity must be > 0' };
  const rsn = String(reason || 'breakage').trim().toLowerCase() || 'breakage';
  const src = source === 'store' ? 'store_stock' : 'counter_stock';
  const stamp = VALID_DATE.test(String(date || '')) && date < new Date().toISOString().slice(0, 10)
    ? `${date} 12:00:00` : null;
  const item = one(db, 'SELECT id FROM inventory_items WHERE id = ?', [id]);
  if (!item) return { success: false, error: 'Item not found' };
  if (!hasColumn(db, 'inventory_items', src)) {
    return { success: false, error: `${src} column missing on this schema` };
  }
  db.run('BEGIN IMMEDIATE');
  try {
    db.run(`UPDATE inventory_items SET ${src} = COALESCE(${src},0) - ?,
            current_stock = COALESCE(current_stock,0) - ?${hasColumn(db, 'inventory_items', 'updated_at') ? ", updated_at=datetime('now','localtime')" : ''} WHERE id = ?`,
      [q, q, id]);
    const ins = db.prepare(`INSERT INTO stock_movements
      (inventory_item_id, movement_type, quantity, reference_type, reference_id, reason, notes, created_by, created_at)
      VALUES (?, 'out', ?, 'daily_register', NULL, ?, ?, ?, ${stamp ? '?' : "datetime('now','localtime')"})`);
    ins.run([id, q, rsn, `${source === 'store' ? 'godown' : 'counter'} out — ${String(note || '').slice(0, 160)}`, userId || null, ...(stamp ? [stamp] : [])]);
    ins.free();
    const movementId = db.exec('SELECT last_insert_rowid() AS id')[0].values[0][0];
    db.run('COMMIT');
    return { success: true, movement_id: movementId, qty: q, reason: rsn, source };
  } catch (e) {
    db.run('ROLLBACK');
    return { success: false, error: e.message };
  }
}

// Lifecycle: verifyDay | closeDay | reopenDay — hash always recomputed server-side.
function setDayStatus(db, { date, action, userId } = {}) {
  if (!VALID_DATE.test(String(date || ''))) return { success: false, error: 'Bad date' };
  const rep = getReport(db, date);
  if (rep.status === 'setup_required') return { success: false, error: 'Configure the register first' };
  if (rep.status !== 'ok') return { success: false, error: rep.error || 'Report unavailable' };
  const cur = rep.report_status;

  if (action === 'verifyDay') {
    if (!['draft', 'stale'].includes(cur)) return { success: false, error: `Cannot verify a ${cur} day` };
    if (rep.warnings.catalogue_issues.length) {
      return { success: false, error: 'Catalogue has issues — fix them before verifying' };
    }
    db.run('BEGIN IMMEDIATE');
    try {
      db.run(`INSERT INTO daily_register_reports (business_date, status, dataset_hash, verified_by, verified_at, updated_at)
              VALUES (?, 'verified', ?, ?, datetime('now','localtime'), datetime('now','localtime'))
              ON CONFLICT(business_date) DO UPDATE SET
              status='verified', dataset_hash=excluded.dataset_hash,
              verified_by=excluded.verified_by, verified_at=excluded.verified_at,
              updated_at=datetime('now','localtime')`, [date, rep.dataset_hash, userId || null]);
      db.run(`UPDATE daily_stock_verifications SET status='verified',
              verified_by=COALESCE(verified_by, ?), verified_at=COALESCE(verified_at, datetime('now','localtime')),
              updated_at=datetime('now','localtime')
              WHERE business_date=? AND status='draft' AND ABS(variance) < ?`, [userId || null, date, EPS]);
      db.run('COMMIT');
    } catch (e) { db.run('ROLLBACK'); return { success: false, error: e.message }; }
    return { success: true, status: 'verified', dataset_hash: rep.dataset_hash };
  }

  if (action === 'closeDay') {
    if (cur !== 'verified') return { success: false, error: 'Verify the day before closing it' };
    db.run(`UPDATE daily_register_reports SET status='closed', closed_by=?, closed_at=datetime('now','localtime'),
            updated_at=datetime('now','localtime') WHERE business_date=?`, [userId || null, date]);
    return { success: true, status: 'closed' };
  }

  if (action === 'reopenDay') {
    if (cur !== 'closed') return { success: false, error: 'Only a closed day can be reopened' };
    const role = one(db, `SELECT role FROM users WHERE id = ?`, [userId || -1]);
    if (!role || role.role !== 'owner') {
      return { success: false, error: 'Only the owner can reopen a closed day' };
    }
    db.run(`UPDATE daily_register_reports SET status='stale', updated_at=datetime('now','localtime')
            WHERE business_date=?`, [date]);
    return { success: true, status: 'stale' };
  }

  return { success: false, error: `Unknown action ${action}` };
}

function getHistory(db, date) {
  if (!VALID_DATE.test(String(date || ''))) return { success: false, error: 'Bad date' };
  const verifications = all(db, `
    SELECT v.*, i.name AS item_name, i.display_name,
           vu.name AS verified_by_name, au.name AS approved_by_name
    FROM daily_stock_verifications v
    JOIN inventory_items i ON i.id = v.inventory_item_id
    LEFT JOIN users vu ON vu.id = v.verified_by
    LEFT JOIN users au ON au.id = v.approved_by
    WHERE v.business_date = ?
    ORDER BY i.name`, [date]);
  for (const v of verifications) {
    v.item_name = (v.display_name || '').trim() || v.item_name;
    delete v.display_name;
  }
  const report = one(db, `SELECT * FROM daily_register_reports WHERE business_date = ?`, [date]);
  return { success: true, date, verifications, report: report || null };
}

function getDates(db) {
  const hasCat = hasTable(db, 'daily_register_items');
  const dates = all(db, `
    SELECT business_date AS d FROM daily_stock_verifications
    UNION SELECT business_date FROM daily_register_reports
    ${hasCat ? `UNION SELECT DISTINCT date(created_at) FROM stock_movements
      WHERE inventory_item_id IN (SELECT inventory_item_id FROM daily_register_items WHERE active=1)` : ''}
    ORDER BY d DESC LIMIT 120
  `).map((r) => r.d).filter(Boolean);
  return { success: true, dates };
}

// ---------------------------------------------------------------------------
// Print — A4 portrait, Times, bordered register look, blank-not-zero cells.
// ---------------------------------------------------------------------------
function esc(s) { return excise.escapeHtml(String(s == null ? '' : s)); }
const blank0 = (v) => (Math.abs(Number(v) || 0) < 0.0005 ? '' : String(round3(v)));
const blankInt = (v) => (Math.abs(Number(v) || 0) < 0.0005 ? '' : String(Math.round(v)));

function rateText(r) {
  if (!r.rates || !r.rates.length) return '—';
  if (r.rates.length === 1) return `₹${round3(r.rates[0].rate)}`;
  return r.rates.map((x) => `${x.unit} ₹${round3(x.rate)}×${round3(x.units)}`).join(', ');
}

function buildRegisterPdfHtml(meta, rep, date) {
  const statusLine = rep.report_status.toUpperCase()
    + (rep.verified_at ? ` · verified ${esc(rep.verified_at)}` : '')
    + (rep.closed_at ? ` · closed ${esc(rep.closed_at)}` : '');
  // Column sums over a row set — print totals are computed here because the
  // payload's section subtotals are premises-only.
  const sum = (rows, k) => round3(rows.reduce((s, r) => s + (Number(r[k]) || 0), 0));
  // open→close in one cell ('0→9'); the day moved only when they differ.
  const lvlTxt = (a, b) => {
    const x = Number(a) || 0, y = Number(b) || 0;
    if (Math.abs(x) < EPS && Math.abs(y) < EPS) return '';
    return Math.abs(x - y) < EPS ? String(round3(x)) : `${round3(x)}→${round3(y)}`;
  };
  let rowNo = 0;
  const bodyRows = [];
  for (const sec of rep.sections) {
    const secRows = rep.items.filter((x) => x.category_key === sec.key);
    if (!secRows.length) continue; // pool-scoped export — no empty section blocks
    bodyRows.push(`<tr class="sec"><td colspan="14">${esc(sec.label.toUpperCase())}</td></tr>`);
    for (const r of secRows) {
      rowNo += 1;
      const v = r.verification;
      const phys = v ? String(v.physical_closing) : '';
      const vari = !v ? '' : (Math.abs(v.variance) < EPS ? '0' : (v.variance > 0 ? '+' : '') + round3(v.variance));
      bodyRows.push(`<tr>
        <td class="c">${rowNo}</td>
        <td class="l">${esc(r.name)}</td>
        <td class="c">${r.bottle_size_ml || ''}</td>
        <td class="r">${lvlTxt(r.c_open, r.c_close)}</td>
        <td class="r">${lvlTxt(r.s_open, r.s_close)}</td>
        <td class="r">${blankInt(r.opening)}</td>
        <td class="r">${blank0(r.s_in)}</td>
        <td class="r">${blank0(r.c_in)}</td>
        <td class="r">${blankInt(r.sold)}</td>
        <td class="r">${blankInt(r.closing)}</td>
        <td class="r">${phys}</td>
        <td class="r ${v && Math.abs(v.variance) >= EPS ? 'bad' : ''}">${vari}</td>
        <td class="c sm">${esc(rateText(r))}</td>
        <td class="r">${blank0(r.amount)}</td>
      </tr>`);
    }
    bodyRows.push(`<tr class="sub"><td></td><td class="l">${esc(sec.label)} total</td><td></td>
      <td class="r">${lvlTxt(sum(secRows, 'c_open'), sum(secRows, 'c_close'))}</td>
      <td class="r">${lvlTxt(sum(secRows, 's_open'), sum(secRows, 's_close'))}</td>
      <td class="r">${blankInt(sum(secRows, 'opening'))}</td>
      <td class="r">${blank0(sum(secRows, 's_in'))}</td><td class="r">${blank0(sum(secRows, 'c_in'))}</td>
      <td class="r">${blankInt(sum(secRows, 'sold'))}</td><td class="r">${blankInt(sum(secRows, 'closing'))}</td>
      <td></td><td></td><td></td><td class="r">${blank0(sum(secRows, 'amount'))}</td></tr>`);
  }
  const t = rep.totals;
  const all = rep.items;
  const w = rep.warnings;
  const notes = [];
  if (w.unlinked_sales.length) notes.push(`${w.unlinked_sales.length} item(s) sold ${round3(w.unlinked_sales.reduce((s, x) => s + x.qty_btl, 0))} btl with no bill line — amount excluded.`);
  if (w.voided_bill_movements) notes.push(`${w.voided_bill_movements} movement(s) belong to voided bills — sold counts, amount excluded.`);
  if (w.opening_mismatches.length) notes.push(`${w.opening_mismatches.length} item(s) opened differently vs last verified physical closing.`);
  if (w.opening_pour_unsupported) notes.push('Open-bottle pour estimates are derived from sale ml only (opening-pour seeds not supported on this schema).');

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    @page { size: A4 portrait; margin: 10mm; }
    body { font-family: 'Times New Roman', Times, serif; color: #111; font-size: 11px; }
    .lic { border: 1.5px solid #000; padding: 6px 10px; margin-bottom: 8px; }
    .lic .n { font-size: 15px; font-weight: bold; letter-spacing: .5px; }
    h1 { font-size: 15px; text-align: center; margin: 8px 0 2px; letter-spacing: 1px; }
    .sub { text-align: center; font-size: 12px; margin-bottom: 4px; }
    .st { text-align: center; font-size: 10px; margin-bottom: 8px; font-weight: bold; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #000; padding: 3px 4px; }
    th { font-size: 10px; }
    .c { text-align: center; } .r { text-align: right; } .l { text-align: left; }
    .sm { font-size: 9px; } .bad { font-weight: bold; }
    tr.sec td { background: #e8e8e8; font-weight: bold; font-size: 10px; letter-spacing: 1px; }
    tr.sub td { background: #f4f4f4; font-weight: bold; font-size: 10px; }
    tr.tot td { font-weight: bold; border-top: 2px solid #000; }
    .notes { border: 1px solid #000; padding: 5px 8px; margin-top: 8px; font-size: 9.5px; }
    .nb { margin-top: 8px; font-size: 9px; font-style: italic; }
    .sig { display: flex; justify-content: space-between; margin-top: 34px; font-size: 11px; }
    .sig div { width: 30%; border-top: 1px solid #000; text-align: center; padding-top: 4px; }
    .ft { margin-top: 10px; font-size: 8.5px; color: #333; display: flex; justify-content: space-between; }
  </style></head><body>
    <div class="lic">
      <div class="n">${esc(meta.restaurantName)}</div>
      <div>Licence: ${esc(meta.licenceType)}${meta.licenceNumber ? ' · ' + esc(meta.licenceNumber) : ''}</div>
      <div>${esc(meta.address)}${meta.district ? ' · ' + esc(meta.district) : ''}</div>
    </div>
    <h1>DAILY STOCK &amp; SALES REGISTER${rep.pool_scope ? ` — ${rep.pool_scope === 'ntp' ? 'NON-TP' : 'TP'} POOL` : ''}</h1>
    <div class="sub">${esc(excise.fmtDate ? excise.fmtDate(date) : date)}</div>
    <div class="st">${esc(statusLine)}</div>
    <table>
      <thead><tr>
        <th>#</th><th>Item</th><th>Size</th><th>Cop</th><th>God</th><th>Tot</th>
        <th>Purch</th><th>G2C</th><th>Sold</th><th>Closing</th><th>Physical</th><th>Var</th>
        <th>Rate ₹</th><th>Amount ₹</th>
      </tr></thead>
      <tbody>
        ${bodyRows.join('\n')}
        <tr class="tot"><td></td><td class="l">GRAND TOTAL</td><td></td>
          <td class="r">${lvlTxt(sum(all, 'c_open'), sum(all, 'c_close'))}</td>
          <td class="r">${lvlTxt(sum(all, 's_open'), sum(all, 's_close'))}</td>
          <td class="r">${blankInt(sum(all, 'opening'))}</td>
          <td class="r">${blank0(sum(all, 's_in'))}</td><td class="r">${blank0(sum(all, 'c_in'))}</td>
          <td class="r">${blankInt(sum(all, 'sold'))}</td><td class="r">${blankInt(t.closing)}</td>
          <td></td><td></td><td></td><td class="r">${blank0(t.amount)}</td></tr>
      </tbody>
    </table>
    ${notes.length ? `<div class="notes"><b>Notes:</b> ${notes.map(esc).join(' ')}</div>` : ''}
    <div class="nb">N.B. Quantities are physical stock by movement date (a pour at 23:58 counts
      on that date even if billed later). Sales amount is billed value allocated by
      movement-date share. Physical counts are entered verbatim.</div>
    <div class="sig"><div>Stock Keeper</div><div>Manager</div><div>Licensee</div></div>
    <div class="ft"><span>Generated ${esc(new Date().toLocaleString('en-IN'))}</span><span>hash ${esc(rep.dataset_hash)}</span></div>
  </body></html>`;
}

// XLSX sheet rows — mirrors the print columns + Category + Status.
function buildRegisterXlsxAoa(meta, rep, date) {
  const aoa = [
    [meta.restaurantName],
    [`Licence: ${meta.licenceType}${meta.licenceNumber ? ' · ' + meta.licenceNumber : ''}`],
    [`DAILY STOCK & SALES REGISTER — ${date} — ${rep.report_status.toUpperCase()}${rep.pool_scope ? ` — ${rep.pool_scope === 'ntp' ? 'NON-TP' : 'TP'} POOL` : ''}`],
    [],
    ['#', 'Category', 'Item', 'Size', 'Cop', 'God', 'Tot', 'Purch', 'G2C',
      'Sold', 'Closing', 'Physical', 'Variance', 'Rate ₹', 'Amount ₹', 'Count Status', 'Pool'],
  ];
  // open→close in one cell — Cop '0→9' means the counter gained 9 today.
  const lvlTxt = (a, b) => {
    const x = Number(a) || 0, y = Number(b) || 0;
    if (Math.abs(x) < EPS && Math.abs(y) < EPS) return '';
    return Math.abs(x - y) < EPS ? round3(x) : `${round3(x)}→${round3(y)}`;
  };
  const poolText = (r) => {
    const tp = Number(r.tp_pool) || 0, ntp = Number(r.ntp_pool) || 0;
    const parts = [];
    if (Math.abs(tp) > EPS) parts.push(`TP ${round3(tp)}`);
    if (Math.abs(ntp) > EPS) parts.push(`NTP ${round3(ntp)}`);
    return parts.join(' / ');
  };
  let i = 0;
  for (const r of rep.items) {
    i += 1;
    aoa.push([i, categoryLabel(r.category_key), r.name, r.bottle_size_ml || '',
      lvlTxt(r.c_open, r.c_close), lvlTxt(r.s_open, r.s_close), r.opening,
      r.s_in, r.c_in, r.sold, r.closing,
      r.verification ? r.verification.physical_closing : '',
      r.verification ? r.verification.variance : '',
      rateText(r), r.amount,
      r.verification ? r.verification.status : '',
      poolText(r)]);
  }
  const sum = (k) => round3(rep.items.reduce((s, r) => s + (Number(r[k]) || 0), 0));
  // Pool-scoped exports — grand total must sum the filtered rows, not
  // premises-level rep.totals (footer must match what's on the sheet).
  aoa.push(['', '', 'GRAND TOTAL', '', lvlTxt(sum('c_open'), sum('c_close')),
    lvlTxt(sum('s_open'), sum('s_close')), sum('opening'), sum('s_in'),
    sum('c_in'), sum('sold'),
    rep.pool_scope ? sum('closing') : rep.totals.closing, '', '', '',
    rep.pool_scope ? sum('amount') : rep.totals.amount, '', '']);
  return aoa;
}

// CSV — same grid as the XLSX sheet, serialized with a UTF-8 BOM so Excel
// opens Marathi/₹ text correctly.
function buildRegisterCsv(meta, rep, date) {
  const aoa = buildRegisterXlsxAoa(meta, rep, date);
  const cell = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + aoa.map((row) => row.map(cell).join(',')).join('\r\n');
}

// ---------------------------------------------------------------------------
// Missed sale from Daily Register — brand → peg/bottle menu → real bill.
// Rush-hour sales that never hit the POS leave stock short at count time;
// FIX only writes an adjustment. This path creates a paid takeaway bill so
// sold/amount/revenue match the shelf.
// ---------------------------------------------------------------------------
// Same-brand bottle SKUs a peg can pour from — mirrors the POS variation
// modal's name cleaning so "ROYAL STAG 750" finds "ROYAL STAG 375" etc.
// Sub-brand children of the same parent shell always match (their names
// may not share tokens). Parent shells themselves never hold stock and are
// excluded as pour sources.
function cleanBrandName(s) {
  return String(s || '').toLowerCase()
    .replace(/\(?\d+(?:\.\d+)?\s*ml\)?/g, ' ')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

const brandMatch = (n, b) => !!(b && n && (n === b || n.startsWith(b) || b.startsWith(n) || n.includes(b)));

function siblingSources(db, itemId) {
  const hasParent = hasColumn(db, 'inventory_items', 'parent_item_id');
  const hasShell = hasColumn(db, 'inventory_items', 'is_parent_brand');
  const cols = `id, name, display_name, bottle_size_ml, counter_stock, current_stock,
    ${hasParent ? 'parent_item_id' : 'NULL AS parent_item_id'},
    ${hasShell ? 'is_parent_brand' : '0 AS is_parent_brand'}`;
  const inv = one(db, `SELECT ${cols} FROM inventory_items WHERE id = ?`, [itemId]);
  if (!inv) return { inv: null, sources: [] };
  const nameOf = (i) => cleanBrandName((i.display_name || '').trim() || i.name);
  const items = all(db, `SELECT ${cols} FROM inventory_items WHERE COALESCE(is_liquor, 0) = 1`);
  const parentName = new Map();
  for (const i of items) if (Number(i.is_parent_brand)) parentName.set(i.id, nameOf(i));
  const brand = nameOf(inv);
  const sources = items
    .filter((i) => {
      if (i.id === inv.id) return true;
      if (Number(i.is_parent_brand)) return false;
      if (inv.parent_item_id && i.parent_item_id === inv.parent_item_id) return true;
      if (i.parent_item_id && brandMatch(parentName.get(i.parent_item_id), brand)) return true;
      return brandMatch(nameOf(i), brand);
    })
    .map((i) => ({
      id: i.id,
      name: (i.display_name || '').trim() || i.name,
      bottle_size_ml: i.bottle_size_ml == null ? null : Number(i.bottle_size_ml),
      counter_stock: Number(i.counter_stock) || 0,
      self: i.id === inv.id,
    }))
    .sort((a, b) => (a.self ? -1 : b.self ? 1 : (Number(b.bottle_size_ml) || 0) - (Number(a.bottle_size_ml) || 0)));
  return { inv, sources };
}

function getItemSaleOptions(db, itemId) {
  const id = Number(itemId);
  if (!Number.isFinite(id) || id <= 0) return { success: false, error: 'Bad item', options: [] };
  if (!hasTable(db, 'menu_items') || !hasColumn(db, 'menu_items', 'inventory_item_id')) {
    return { success: false, error: 'Menu not linked to stock', options: [] };
  }
  const { inv, sources } = siblingSources(db, id);
  if (!inv) return { success: false, error: 'Item not found', options: [] };
  const availCol = hasColumn(db, 'menu_items', 'is_available') ? 'AND COALESCE(mi.is_available, 1) = 1' : '';
  const options = all(db, `
    SELECT mi.id AS menu_item_id, mi.name, mi.price,
           mi.peg_size_ml, mi.inventory_item_id,
           ii.bottle_size_ml
    FROM menu_items mi
    JOIN inventory_items ii ON ii.id = mi.inventory_item_id
    WHERE mi.inventory_item_id = ? ${availCol}
    ORDER BY CASE WHEN mi.peg_size_ml IS NULL THEN 1 ELSE 0 END,
             mi.peg_size_ml ASC, mi.price ASC`, [id]);
  return {
    success: true,
    item: {
      id: inv.id,
      name: (inv.display_name || '').trim() || inv.name,
      bottle_size_ml: inv.bottle_size_ml,
      current_stock: inv.current_stock,
    },
    options: options.map((o) => ({
      menu_item_id: o.menu_item_id,
      name: o.name,
      price: Number(o.price) || 0,
      peg_size_ml: o.peg_size_ml == null ? null : Number(o.peg_size_ml),
      bottle_size_ml: o.bottle_size_ml == null ? null : Number(o.bottle_size_ml),
      inventory_item_id: o.inventory_item_id,
      unit_label: o.peg_size_ml == null
        ? (o.bottle_size_ml ? `Bottle (${o.bottle_size_ml}ml)` : 'Bottle')
        : `${o.peg_size_ml}ml peg`,
    })),
    sources,
  };
}

function getItemDayBills(db, date, itemId) {
  if (!VALID_DATE.test(String(date || ''))) return { success: false, error: 'Bad date', bills: [] };
  const id = Number(itemId);
  if (!Number.isFinite(id) || id <= 0) return { success: false, error: 'Bad item', bills: [] };
  if (!hasTable(db, 'bill_items')) return { success: true, bills: [] };
  const hasVoided = hasColumn(db, 'bills', 'is_voided');
  // Prefer movement-date attribution (same as moneyByItem) so midnight-split
  // and register Sold stay consistent; fall back to paid_at/created_at.
  let bills = [];
  if (hasTable(db, 'stock_movements')) {
    bills = all(db, `
      SELECT b.id, b.bill_number, b.grand_total, b.paid_at, b.payment_method,
             ${hasVoided ? 'COALESCE(b.is_voided,0)' : '0'} AS is_voided,
             SUM(bi.quantity * (sm.quantity / NULLIF(denom.t, 0))) AS units,
             SUM(bi.line_total * (sm.quantity / NULLIF(denom.t, 0))) AS amount,
             GROUP_CONCAT(DISTINCT CASE
               WHEN bi.peg_size_ml IS NULL THEN 'Btl'
               ELSE bi.peg_size_ml || 'ml' END) AS sizes,
             GROUP_CONCAT(DISTINCT COALESCE(NULLIF(TRIM(src.display_name),''), src.name)) AS sources
      FROM stock_movements sm
      JOIN bill_items bi ON bi.id = sm.bill_item_id
      JOIN bills b ON b.id = bi.bill_id
      LEFT JOIN inventory_items src ON src.id = sm.inventory_item_id
      JOIN (
        SELECT bill_item_id, SUM(quantity) AS t FROM stock_movements
        WHERE bill_item_id IS NOT NULL GROUP BY bill_item_id
      ) denom ON denom.bill_item_id = sm.bill_item_id
      WHERE sm.movement_type = 'out' AND sm.bill_item_id IS NOT NULL
        AND bi.inventory_item_id = ?
        AND date(sm.created_at) = ?
      GROUP BY b.id
      ORDER BY b.id DESC`, [id, date]);
  }
  if (!bills.length) {
    const dateExpr = hasColumn(db, 'bills', 'created_at')
      ? 'date(COALESCE(b.paid_at, b.created_at))'
      : 'date(b.paid_at)';
    bills = all(db, `
      SELECT b.id, b.bill_number, b.grand_total, b.paid_at, b.payment_method,
             ${hasVoided ? 'COALESCE(b.is_voided,0)' : '0'} AS is_voided,
             SUM(bi.quantity) AS units,
             SUM(bi.line_total) AS amount,
             GROUP_CONCAT(DISTINCT CASE
               WHEN bi.peg_size_ml IS NULL THEN 'Btl'
               ELSE bi.peg_size_ml || 'ml' END) AS sizes,
             GROUP_CONCAT(DISTINCT COALESCE(NULLIF(TRIM(src.display_name),''), src.name)) AS sources
      FROM bills b
      JOIN bill_items bi ON bi.bill_id = b.id
      LEFT JOIN inventory_items src ON src.id = bi.inventory_item_id
      WHERE bi.inventory_item_id = ?
        AND ${dateExpr} = ?
      GROUP BY b.id
      ORDER BY b.id DESC`, [id, date]);
  }
  // Per-bill TP/NTP source for THIS item's lines — same pool replay the
  // registers use (exempt_out = NTP-sourced portion). Pool is computed on
  // the lines of this brand only, not the whole bill.
  let linePools = null;
  let itemLines = null;
  try {
    linePools = excise.getSaleLinePools(db);
    itemLines = all(db,
      'SELECT id, bill_id FROM bill_items WHERE inventory_item_id = ?', [id]);
  } catch (_) { linePools = null; itemLines = null; }
  const poolOf = (billId) => {
    if (!linePools || !itemLines) return null;
    let qty = 0, ntp = 0;
    for (const l of itemLines) {
      if (l.bill_id !== billId) continue;
      const p = linePools.get(l.id);
      if (!p) continue;
      qty += Number(p.qty) || 0;
      ntp += Number(p.ntp) || 0;
    }
    if (qty <= 0) return null;
    const tp = qty - ntp;
    return ntp > EPS && tp > EPS ? 'mixed' : ntp > EPS ? 'ntp' : 'tp';
  };

  // Line-level detail — the Shift-sale modal needs the exact bill_items
  // row (return cap = quantity − returned_quantity) to target.
  const linesByBill = new Map();
  if (bills.length) {
    try {
      const hasRetQty = hasColumn(db, 'bill_items', 'returned_quantity');
      const billIds = bills.map((b) => b.id);
      const ph = billIds.map(() => '?').join(',');
      for (const l of all(db,
        `SELECT id, bill_id, quantity, unit_price, line_total, peg_size_ml,
                item_name_snapshot, ${hasRetQty ? 'COALESCE(returned_quantity,0)' : '0'} AS returned_quantity
         FROM bill_items WHERE bill_id IN (${ph}) AND inventory_item_id = ?`,
        [...billIds, id])) {
        if (!linesByBill.has(l.bill_id)) linesByBill.set(l.bill_id, []);
        linesByBill.get(l.bill_id).push(l);
      }
    } catch (_) { /* lines stay empty — shift picker shows bills only */ }
  }

  return {
    success: true,
    bills: bills.map((b) => ({
      id: b.id,
      bill_number: b.bill_number,
      grand_total: Number(b.grand_total) || 0,
      paid_at: b.paid_at,
      payment_method: b.payment_method,
      is_voided: Number(b.is_voided) || 0,
      units: round3(b.units),
      amount: round3(b.amount),
      sizes: b.sizes || '',
      sources: b.sources || '',
      pool: poolOf(b.id),
      lines: linesByBill.get(b.id) || [],
    })),
  };
}

// Retarget stock/bill timestamps onto the register business date so Sold and
// Amount land on the day being counted (not "now" if the clerk is catching up).
function stampMissedSaleToDate(db, billId, orderId, date) {
  // Register date + the clerk's actual time-of-day — a back-dated catch-up
  // bill keeps the real entry time instead of a synthetic 21:30, so Order
  // History ordering and time-based audits stay truthful.
  const ts = `${date} ${new Date().toTimeString().slice(0, 8)}`;
  const biIds = all(db, 'SELECT id FROM bill_items WHERE bill_id = ?', [billId]).map((r) => r.id);
  if (biIds.length && hasTable(db, 'stock_movements')) {
    const ph = biIds.map(() => '?').join(',');
    db.run(`UPDATE stock_movements SET created_at = ? WHERE bill_item_id IN (${ph})`, [ts, ...biIds]);
  }
  if (hasColumn(db, 'bills', 'paid_at')) {
    db.run(`UPDATE bills SET paid_at = ? WHERE id = ?`, [ts, billId]);
  }
  if (hasColumn(db, 'bills', 'created_at')) {
    db.run(`UPDATE bills SET created_at = ? WHERE id = ?`, [ts, billId]);
  }
  if (orderId && hasTable(db, 'orders')) {
    if (hasColumn(db, 'orders', 'created_at')) {
      db.run(`UPDATE orders SET created_at = ? WHERE id = ?`, [ts, orderId]);
    }
    if (hasColumn(db, 'orders', 'updated_at')) {
      db.run(`UPDATE orders SET updated_at = ? WHERE id = ?`, [ts, orderId]);
    }
  }
}

function createMissedSale(db, {
  date, itemId, lines, userId = null, paymentMethod = 'cash',
  pool = null, sourceItemId = null,
} = {}) {
  if (!VALID_DATE.test(String(date || ''))) return { success: false, error: 'Bad date' };
  const id = Number(itemId);
  if (!Number.isFinite(id) || id <= 0) return { success: false, error: 'Bad item' };
  if (!Array.isArray(lines) || !lines.length) {
    return { success: false, error: 'Pick at least one peg or bottle' };
  }

  const report = one(db, 'SELECT status FROM daily_register_reports WHERE business_date = ?', [date]);
  if (report && report.status === 'closed') {
    return { success: false, error: 'Day is closed — reopen it first (owner only)' };
  }

  const opts = getItemSaleOptions(db, id);
  if (!opts.success) return { success: false, error: opts.error || 'No menu sizes' };
  if (!opts.options.length) {
    return { success: false, error: 'No menu peg/bottle linked to this brand — add sizes in Menu first' };
  }
  const byMenu = new Map(opts.options.map((o) => [o.menu_item_id, o]));

  // Pour source — the SKU the stock actually drains. Operator can pick any
  // same-brand sibling bottle (e.g. the 375ml when the register row is 750).
  // Validated against the brand's sibling set; defaults to each line's link.
  const srcPool = pool === 'ntp' || pool === 'tp' ? pool : null;
  const srcById = new Map((opts.sources || []).map((s) => [s.id, s]));
  let src = null;
  if (sourceItemId != null) {
    const sid = Number(sourceItemId);
    src = srcById.get(sid) || null;
    if (!src) return { success: false, error: 'Pour source must be a bottle of this brand' };
  }

  const billItems = [];
  for (const line of lines) {
    const mid = Number(line.menu_item_id);
    const qty = Number(line.quantity);
    if (!Number.isFinite(mid) || !byMenu.has(mid)) {
      return { success: false, error: 'Unknown menu size for this brand' };
    }
    if (!Number.isFinite(qty) || qty <= 0 || qty > 999) {
      return { success: false, error: 'Quantity must be between 1 and 999' };
    }
    const o = byMenu.get(mid);
    // Operator rate override — the register bill modal lets the counter staff
    // edit the price for THIS bill only (area/happy-hour rates). Off-list
    // rates get flagged price_overridden downstream by rateFlags.
    const p = Number(line.unit_price);
    const unitPrice = Number.isFinite(p) && p > 0 && p <= 100000 ? p : o.price;
    billItems.push({
      menu_item_id: o.menu_item_id,
      name: o.name,
      quantity: qty,
      unit_price: unitPrice,
      inventory_item_id: src ? src.id : o.inventory_item_id,
      peg_size_ml: o.peg_size_ml,
      // Source-bottle size feeds the peg→bottle conversion (line ml ÷ source
      // bottle ml), so the source SKU's size must ride the bill item.
      bottle_size_ml: src ? (src.bottle_size_ml || o.bottle_size_ml) : o.bottle_size_ml,
      is_liquor: true,
    });
  }

  const method = ['cash', 'upi', 'card', 'khata'].includes(String(paymentMethod || '').toLowerCase())
    ? String(paymentMethod).toLowerCase()
    : 'cash';

  // Fresh takeaway order — never reuse an open POS quick-order cart.
  const hasOrderType = hasColumn(db, 'orders', 'order_type');
  const hasNotes = hasColumn(db, 'orders', 'notes');
  const note = `Missed sale · Daily Register · ${opts.item.name} · ${date}`;
  let orderId;
  try {
    if (hasOrderType && hasNotes) {
      db.run(
        `INSERT INTO orders (table_id, user_id, status, order_type, notes, created_at, updated_at)
         VALUES (NULL, ?, 'open', 'takeaway', ?, datetime('now','localtime'), datetime('now','localtime'))`,
        [userId || null, note],
      );
    } else if (hasOrderType) {
      db.run(
        `INSERT INTO orders (table_id, user_id, status, order_type, created_at, updated_at)
         VALUES (NULL, ?, 'open', 'takeaway', datetime('now','localtime'), datetime('now','localtime'))`,
        [userId || null],
      );
    } else {
      db.run(
        `INSERT INTO orders (table_id, user_id, status, created_at, updated_at)
         VALUES (NULL, ?, 'open', datetime('now','localtime'), datetime('now','localtime'))`,
        [userId || null],
      );
    }
    orderId = db.exec('SELECT last_insert_rowid() AS id')[0].values[0][0];
  } catch (e) {
    return { success: false, error: e.message || 'Could not open order' };
  }

  const { BillingTransactionService } = require('../commercial/BillingTransactionService');
  const billing = new BillingTransactionService(db);
  let result;
  try {
    result = billing.generateBill({
      orderId,
      tableId: null,
      userId: userId || null,
      items: billItems,
      paymentMethod: method,
      createdBy: userId || null,
      idempotencyKey: `missed-sale-${date}-${id}-${orderId}-${Date.now()}`,
    });
    billing.completePayment({
      billId: result.billId,
      paymentMethod: method,
      collectedBy: userId || null,
      amount: result.grandTotal,
      idempotencyKey: `missed-pay-${result.billId}`,
    });
    stampMissedSaleToDate(db, result.billId, result.orderId || orderId, date);
    // Pool tagging — 'sale_ntp' forces full NTP attribution, 'clear_tp'
    // drains excise-tracked stock only. Movement-level reasons work for
    // back-dated bills (unlike timeline priority markers) and keep the
    // bill in the main ledger (bill_ledger stays 0, no alt-register hiding).
    if (srcPool) {
      try {
        const biIds = all(db, 'SELECT id FROM bill_items WHERE bill_id = ?', [result.billId]).map((r) => r.id);
        if (biIds.length) {
          const ph = biIds.map(() => '?').join(',');
          db.run(`UPDATE stock_movements SET reason = ?
                  WHERE bill_item_id IN (${ph}) AND COALESCE(is_reversal, 0) = 0`,
            [srcPool === 'ntp' ? ALT_REASON : 'clear_tp', ...biIds]);
        }
      } catch (e) {
        console.warn('missed-sale pool tag failed:', e.message);
      }
    }
  } catch (e) {
    try {
      db.run(`UPDATE orders SET status='cancelled', updated_at=datetime('now','localtime') WHERE id=? AND status='open'`, [orderId]);
    } catch (_) { /* best-effort */ }
    return { success: false, error: e.message || 'Bill failed' };
  }

  return {
    success: true,
    billId: result.billId,
    billNumber: result.billNumber,
    orderId: result.orderId || orderId,
    grandTotal: result.grandTotal,
    item: opts.item.name,
  };
}

// Shift a wrongly-rung sale to the correct brand — bill-true: the source
// line is returned (credit note, stock back to counter, Sold unwinds via
// sale_return, money nets through the refund row) and the correct item is
// billed at its own rate in one flow. ONE outer transaction covers both
// halves — inner _inTransaction calls see db._inTx and run flat, so any
// failure (return OR the new bill) rolls the entire shift back. Either the
// shift lands completely or nothing moved.
function shiftSale(db, {
  date, billId, billItemId, quantity, toItemId, lines,
  pool = null, sourceItemId = null, paymentMethod = null,
  reason = null, userId = null, idempotencyKey = null,
} = {}) {
  if (!VALID_DATE.test(String(date || ''))) return { success: false, error: 'Bad date' };
  const report = one(db, 'SELECT status FROM daily_register_reports WHERE business_date = ?', [date]);
  if (report && report.status === 'closed') {
    return { success: false, error: 'Day is closed — reopen it first (owner only)' };
  }
  const bid = Number(billId);
  const biId = Number(billItemId);
  const qty = Number(quantity);
  const toId = Number(toItemId);
  if (!Number.isFinite(bid) || bid <= 0) return { success: false, error: 'Pick the bill' };
  if (!Number.isFinite(biId) || biId <= 0) return { success: false, error: 'Pick the bill line' };
  if (!Number.isFinite(qty) || qty <= 0) return { success: false, error: 'Quantity must be positive' };
  if (!Number.isFinite(toId) || toId <= 0) return { success: false, error: 'Pick the correct brand' };
  if (!Array.isArray(lines) || !lines.length) {
    return { success: false, error: 'Pick a peg or bottle for the correct brand' };
  }

  const bill = one(db, 'SELECT id, bill_number, is_voided, payment_method FROM bills WHERE id = ?', [bid]);
  if (!bill) return { success: false, error: 'Bill not found' };
  if (Number(bill.is_voided)) return { success: false, error: 'Bill is voided' };
  const bi = one(db,
    'SELECT id, inventory_item_id, item_name_snapshot, quantity, returned_quantity, unit_price FROM bill_items WHERE id = ? AND bill_id = ?',
    [biId, bid]);
  if (!bi) return { success: false, error: 'Line not found on that bill' };
  const remaining = Number(bi.quantity) - (Number(bi.returned_quantity) || 0);
  if (qty > remaining + EPS) {
    return { success: false, error: `Only ${remaining} returnable on that line` };
  }
  if (toId === Number(bi.inventory_item_id)) {
    return { success: false, error: 'Target is the same item — nothing to shift' };
  }
  const target = one(db, 'SELECT id, name FROM inventory_items WHERE id = ? AND is_liquor = 1', [toId]);
  if (!target) return { success: false, error: 'Correct brand not found' };

  const { BillingTransactionService } = require('../commercial/BillingTransactionService');
  const billing = new BillingTransactionService(db);
  const note = `sale_shift → ${target.name}${reason ? ' · ' + String(reason).slice(0, 120) : ''}`;

  // ONE transaction — return + replacement bill. Nested _inTransaction
  // calls see db._inTx and run flat inside it; createMissedSale failures
  // are converted to a throw so its success:false also rolls the return
  // back. All-or-nothing.
  const already = db._inTx;
  let ret, sale;
  try {
    if (!already) { db.run('BEGIN'); db._inTx = true; }
    ret = billing.returnBillItems({
      billId: bid,
      items: [{ bill_item_id: biId, quantity: qty }],
      returnedBy: userId || null,
      reason: note,
      refundMethod: ['cash', 'upi', 'card'].includes(String(paymentMethod || '').toLowerCase())
        ? String(paymentMethod).toLowerCase() : 'cash',
      idempotencyKey: idempotencyKey ? `${idempotencyKey}-ret` : null,
    });
    sale = createMissedSale(db, {
      date, itemId: toId, lines, userId,
      paymentMethod: paymentMethod || bill.payment_method || 'cash',
      pool, sourceItemId,
    });
    if (!sale?.success) throw new Error(sale?.error || 'New bill failed');
    if (!already) { db.run('COMMIT'); db._inTx = false; }
  } catch (e) {
    if (!already) {
      try { db.run('ROLLBACK'); } catch (_) { /* tx may already be dead */ }
      db._inTx = false;
      return { success: false, error: e.message || 'Shift failed' };
    }
    throw e; // nested — let the outer tx roll back everything
  }

  return {
    success: true,
    returnId: ret?.returnId || null,
    returnNumber: ret?.returnNumber || null,
    billId: sale.billId,
    billNumber: sale.billNumber,
    grandTotal: sale.grandTotal,
    item: sale.item,
  };
}

module.exports = {
  EPS, VALID_DATE, CATEGORY_ORDER, categoryKeyOf, categoryRank, categoryLabel,
  fnv1a, wholeBottles, parseCountInput, formatCountSplit,
  fingerprintDataset, physicalBuckets, cumSaleMlPhysical,
  suggestCatalog, getCatalog, saveCatalog, addCatalogItem,
  getReport, buildDayReport, systemClosingFor,
  savePhysical, countAllAsSystem, applyCorrection, setDayStatus, getHistory, getDates,
  quickReceive, recordOut,
  buildRegisterPdfHtml, buildRegisterXlsxAoa, buildRegisterCsv,
  getItemSaleOptions, getItemDayBills, createMissedSale, stampMissedSaleToDate, shiftSale,
};
