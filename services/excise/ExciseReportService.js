// services/excise/ExciseReportService.js
// Read-only excise reporting layer. ONE authoritative dataset feeds every
// report (FL-3A daily, FL-3 period, month-wise, litre-wise, FLR-4).
// No writes. No electron imports — pure sql.js-compatible queries so the
// module is unit-testable.
//
// Client-confirmed rules implemented here:
//  - A peg sale stays under the SOURCE bottle's size column as a fractional
//    bottle (stock_movements.quantity is already qty*peg_ml/bottle_ml).
//  - Cancelled bills/purchases vanish entirely (reversal pairs excluded).
//  - Breakage/uttage ('out' + reason) is separated from sales.
//  - excise_exempt (direct/no-TP) purchases are fully invisible to excise:
//    tracked in a separate exempt pool, consumed FIRST by outbound
//    movements, and excluded from receipts, sales, opening and closing.
//  - Blank client fields stay blank (Bulk Litres, Corresponding Month, Rem.).

const { ALT_REASON } = require('../../electron/utils/ledger');

// ---------------------------------------------------------------------------
// Classification + size grids (client PDF format — NOT the older official
// 325ml form; see EXCISE_FINAL_COMPLIANCE_IMPLEMENTATION_PLAN.md §13)
// ---------------------------------------------------------------------------

const GRID_SPIRITS = [2000, 1000, 500, 750, 650, 375, 330, 275, 180, 90, 60];
const GRID_STANDARD = [1000, 500, 750, 650, 375, 330, 275, 180, 90, 60];

const SECTION_DEFS = [
  { key: 'spirits-im',    label: 'Spirits Indian Made', cls: 'spirits',   origin: 'im',  grid: GRID_SPIRITS },
  { key: 'spirits-imp',   label: 'Spirits Imported',    cls: 'spirits',   origin: 'imp', grid: GRID_SPIRITS },
  { key: 'wine-im',       label: 'Wines Indian',        cls: 'wine',      origin: 'im',  grid: GRID_STANDARD },
  { key: 'wine-imp',      label: 'Wines Imported',      cls: 'wine',      origin: 'imp', grid: GRID_STANDARD },
  { key: 'fermented',     label: 'Fermented Liquors',   cls: 'fermented', origin: null,  grid: GRID_STANDARD },
  { key: 'mild',          label: 'Mild Liquors',        cls: 'mild',      origin: null,  grid: GRID_STANDARD },
  { key: 'mml',           label: 'MML (Country Liquor)', cls: 'mml',      origin: null,  grid: GRID_SPIRITS },
  { key: 'bitters',       label: 'Bitters',             cls: 'bitters',   origin: null,  grid: GRID_STANDARD },
  { key: 'unclassified',  label: 'Unclassified',        cls: null,        origin: null,  grid: GRID_SPIRITS },
];

// Category filter — groups report sections into the labels bar staff use.
// IMFL and MML lead: those are the everyday registers; the rest are occasional.
// Daily Register + Chatai only — other excise reports keep the full matrix.
const SECTION_GROUP_DEFS = [
  { key: 'imfl',     label: 'IMFL',     sections: ['spirits-im'] },
  { key: 'mml',      label: 'MML',      sections: ['mml'] },
  { key: 'wine',     label: 'Wine',     sections: ['wine-im', 'wine-imp'] },
  { key: 'imported', label: 'Imported', sections: ['spirits-imp'] },
  { key: 'beer',     label: 'Beer',     sections: ['fermented', 'mild'] },
  { key: 'other',    label: 'Others',   sections: ['bitters', 'unclassified'] },
];

// filter: undefined | 'all' | group key | section key | array of section keys
// → Set of section keys to keep, or null for no filtering.
function resolveSectionKeys(filter) {
  if (!filter || filter === 'all') return null;
  const group = SECTION_GROUP_DEFS.find((g) => g.key === filter);
  if (group) return new Set(group.sections);
  const arr = Array.isArray(filter) ? filter : [filter];
  const keys = arr.filter((k) => SECTION_DEFS.some((s) => s.key === k));
  return keys.length ? new Set(keys) : null;
}

// Groups that actually contain items — chip list for the UI. Always computed
// BEFORE filtering so the chips don't vanish when a category is selected.
function populatedSectionGroups(ds) {
  const present = new Set(ds.items.map((i) => i.section.key));
  return SECTION_GROUP_DEFS
    .filter((g) => g.sections.some((k) => present.has(k)))
    .map((g) => ({ key: g.key, label: g.label }));
}

// FLR-4 column matrix — client's expanded layout (dipak monthly.pdf).
// parent = top-level header (Spirits/Wine/Fermented/Mild/Bitters/Rem.)
// sub    = second-level header (Imported / Indian Made / No.of Bottles)
const FLR4_GROUPS = [
  { key: 'sp_imp', parent: 'Spirits',         sub: 'Imported',    cls: 'spirits',   origin: 'imp', sizes: [750, 375] },
  { key: 'sp_im',  parent: 'Spirits',         sub: 'Indian Made', cls: 'spirits',   origin: 'im',  sizes: [275, 2000, 1000, 500, 750, 375, 180, 90, 60, 50] },
  { key: 'wn_imp', parent: 'Wine',            sub: 'Imported',    cls: 'wine',      origin: 'imp', sizes: [750, 375] },
  { key: 'wn_im',  parent: 'Wine',            sub: 'Indian Made', cls: 'wine',      origin: 'im',  sizes: [330, 750, 375, 180] },
  { key: 'fer',    parent: 'Fermented Liquor', sub: null,         cls: 'fermented', origin: null,  sizes: [650, 500, 330, 275] },
  { key: 'mild',   parent: 'Mild Liquor',     sub: null,          cls: 'mild',      origin: null,  sizes: [650, 500, 330, 275] },
  { key: 'mml',    parent: 'MML',             sub: null,          cls: 'mml',       origin: null,  sizes: null },
  { key: 'bit',    parent: 'Bitters',         sub: null,          cls: 'bitters',   origin: null,  sizes: null },
  { key: 'rem',    parent: 'Rem.',            sub: null,          cls: null,        origin: null,  sizes: null },
];

const BREAKAGE_REASONS = new Set(['breakage', 'uttage', 'wastage', 'damaged']);

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// House default sell order — which pool a sale drains when the brand has no
// explicit marker. Written by the Bar Stock 'Sell first' toggle as a single
// settings write (was: ~300 marker movements per flip). Per-brand markers
// (pool_tp_first / pool_ntp_first) still override this default.
function poolDefault(db) {
  try {
    const r = all(db, "SELECT value FROM settings WHERE key='pool_default_priority'");
    return String(r[0]?.value || '').toLowerCase() === 'tp' ? 'tp' : 'ntp';
  } catch (_) { return 'ntp'; }
}

function all(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

function hasColumn(db, table, column) {
  const res = db.exec(`PRAGMA table_info(${table})`);
  return !!(res[0] && res[0].values.some((r) => r[1] === column));
}

function fmtNum(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num) || Math.abs(num) < 0.0005) return '';
  const rounded = Math.round(num);
  if (Math.abs(num - rounded) < 0.001) return String(rounded);
  return num.toFixed(3).replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');
}

// Client registers print 0 in every cell (brandwise/chatai daily grids and
// FLR-4 balance rows) — same formatting but zero renders as "0".
function fmtNum0(value) {
  const out = fmtNum(value);
  return out === '' ? '0' : out;
}

function fmtDate(value) {
  const d = new Date(`${value}T00:00:00`);
  if (Number.isNaN(d.getTime())) return value;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${String(d.getDate()).padStart(2, '0')}-${months[d.getMonth()]}-${d.getFullYear()}`;
}

// Chatai date rows: "1. Aug 2026" (client format).
function fmtChataiDate(value) {
  const d = new Date(`${value}T00:00:00`);
  if (Number.isNaN(d.getTime())) return value;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d.getDate()}. ${months[d.getMonth()]} ${d.getFullYear()}`;
}

function sizeLabel(size) {
  if (size === 2000) return '2 ltr';
  if (size === 1000) return '1 ltr';
  return String(size);
}

function pad2(n) { return String(n).padStart(2, '0'); }

// Local-date formatting — toISOString() would shift the date by the UTC offset.
function localDateStr(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function dayBefore(dateStr) {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() - 1);
  return localDateStr(d);
}

function dateRange(from, to) {
  const out = [];
  const d = new Date(`${from}T00:00:00`);
  const end = new Date(`${to}T00:00:00`);
  while (d <= end) {
    out.push(localDateStr(d));
    d.setDate(d.getDate() + 1);
  }
  return out;
}

function monthRange(year, month) {
  const lastDay = new Date(year, month, 0).getDate();
  const mm = String(month).padStart(2, '0');
  return {
    from: `${year}-${mm}-01`,
    to: `${year}-${mm}-${String(lastDay).padStart(2, '0')}`,
  };
}

// Excise year = April–March (FLR-4 "from 1st April" rows).
function fyStartFor(year, month) {
  return month >= 4 ? `${year}-04-01` : `${year - 1}-04-01`;
}

function blankSizeMap(sizes) {
  const m = {};
  sizes.forEach((s) => { m[s] = 0; });
  return m;
}

// Brand display name for excise reports — drops a size token that just
// repeats the row's own size column ("100 Piper 180ml" under the 180 col
// reads "100 Piper"). Only strips when the token equals bottle_size_ml,
// so a mismatched label (name says 180 but item is 750) stays visible as
// a data-red-flag. Inventory/menu names are untouched.
function stripSizeFromName(name, bottleSizeMl) {
  const size = Number(bottleSizeMl) || 0;
  const raw = String(name || '').trim();
  if (!raw || size <= 0) return raw;
  const litres = String(size / 1000).replace('.', '\\.');
  const token = `(?:${size}\\s*(?:ml|m\\.?l\\.?)|${litres}\\s*(?:l|ltr|litre)s?)`;
  // Trailing — "…180ml", "…(180 ml)", "…- 0.18L"
  let out = raw.replace(new RegExp(`[\\s\\(\\[\\-–—]*${token}[\\s\\)\\]]*\\s*$`, 'i'), '').trim();
  // Inline — "100 Piper 180ML Nips"
  if (out === raw) out = raw.replace(new RegExp(`\\s*${token}\\b`, 'i'), ' ').replace(/\s{2,}/g, ' ').trim();
  return out || raw;
}

function nearestSize(size, grid) {
  const s = Number(size);
  if (!Number.isFinite(s) || s <= 0) return null;
  if (grid.includes(s)) return s;
  return grid.reduce((a, b) => (Math.abs(b - s) < Math.abs(a - s) ? b : a), grid[0]);
}

function sectionFor(item) {
  const cls = (item.excise_class || '').toString().trim().toLowerCase() || null;
  const origin = (item.origin || '').toString().trim().toLowerCase() === 'imp' ? 'imp' : 'im';
  if (!cls) return SECTION_DEFS.find((s) => s.key === 'unclassified');
  return SECTION_DEFS.find((s) => s.cls === cls && (s.origin === null || s.origin === origin))
    || SECTION_DEFS.find((s) => s.cls === cls)
    || SECTION_DEFS.find((s) => s.key === 'unclassified');
}

function getExciseMeta(db) {
  const pairs = {};
  try {
    all(db, "SELECT key, value FROM settings WHERE key IN ('restaurant_name','restaurant_address','excise_licence_number','excise_licence_type','excise_district','excise_capacity','excise_address')")
      .forEach((r) => { pairs[r.key] = r.value; });
  } catch (_) { /* settings table optional in tests */ }
  return {
    restaurantName: pairs.restaurant_name || 'HotelBarDost Bar & Restaurant',
    address: pairs.excise_address || pairs.restaurant_address || '',
    licenceNumber: pairs.excise_licence_number || '',
    licenceType: pairs.excise_licence_type || 'FL-III',
    district: pairs.excise_district || '',
    capacity: pairs.excise_capacity || '',
  };
}

// ---------------------------------------------------------------------------
// Authoritative dataset
// ---------------------------------------------------------------------------

// One movement query serves both paths — the full-dataset WHERE covers all
// liquor items; the per-item slice filters to a single inventory_item_id for
// the stock-write hot path (seedOpeningPour), which otherwise replayed the
// entire movement history on every stock edit. whereClause is an internal
// constant — never user input.
function loadMovements(db, whereClause, params = []) {
  const exemptCol = hasColumn(db, 'purchases', 'excise_exempt');
  const movTpCol = hasColumn(db, 'stock_movements', 'tp_number');
  return all(db, `
    SELECT sm.id, sm.inventory_item_id, sm.movement_type, sm.quantity,
           sm.reference_type, sm.reference_id, sm.reason,
           sm.is_reversal, sm.related_movement_id,
           date(sm.created_at) AS move_date,
           sm.bill_item_id, sm.purchase_item_id,
           bi.peg_size_ml AS bill_peg_size_ml, bi.quantity AS bill_item_qty,
           ${movTpCol ? "COALESCE(NULLIF(p.tp_number,''), NULLIF(sm.tp_number,'')) AS tp_number" : 'p.tp_number'},
           p.invoice_number,
           ${movTpCol ? "COALESCE(NULLIF(p.tp_date,''), NULLIF(sm.tp_date,'')) AS tp_date" : 'p.tp_date'},
           ${exemptCol ? 'p.excise_exempt' : '0'} AS excise_exempt,
           s.name AS supplier_name
    FROM stock_movements sm
    LEFT JOIN bill_items bi ON sm.bill_item_id = bi.id
    LEFT JOIN purchases p ON sm.reference_type = 'purchase' AND sm.reference_id = p.id
    LEFT JOIN suppliers s ON p.supplier_id = s.id
    WHERE ${whereClause}
    ORDER BY sm.created_at, sm.id
  `, params);
}

// Shared movement classification — reversal-pair exclusion, kind tagging,
// per-item grouping, and the exempt (no-TP) pool attribution pass. One code
// path for the full dataset and the per-item slice so both replay identically.
function annotateMovements(movements, reversedOriginalIds, defPri = 'ntp', itemMap = null) {
  const effective = [];
  const excluded = [];
  for (const m of movements) {
    m.quantity = Number(m.quantity) || 0;
    if (Number(m.is_reversal) === 1 || reversedOriginalIds.has(m.id)) {
      excluded.push(m);
      continue;
    }
    const reason = (m.reason || '').toString().trim().toLowerCase();
    if (m.movement_type === 'in') {
      if (m.reference_type === 'sales_return') {
        // Sales return — goods physically came back but the original sale
        // still rang on the register day (a void is the only true un-ring).
        // Pool it as exempt/NTP stock so TP stock isn't double-counted.
        m.kind = 'sale_return';
        m.exempt = true;
      } else {
        m.kind = 'receipt';
        // Excise-visible receipt = stock that entered through a non-exempt
        // purchase (real TP/invoice trail). Everything else — manual stock
        // adjustments, unreferenced 'in' movements — has no TP and is pooled
        // as exempt, invisible to the register.
        m.exempt = m.reference_type !== 'purchase' || Number(m.excise_exempt) === 1;
      }
    } else if (m.movement_type === 'out') {
      if (BREAKAGE_REASONS.has(reason)) m.kind = 'breakage';
      else if (m.reference_type === 'bill') m.kind = 'sale';
      else m.kind = 'other_out';
    } else if (m.movement_type === 'issue_to_counter' || m.movement_type === 'return_to_store') {
      m.kind = 'transfer';
    } else if (m.movement_type === 'opening_pour') {
      m.kind = 'opening_pour'; // open-bottle seed — ledger-only, not a sale/receipt
    } else {
      m.kind = 'adjustment';
    }
    effective.push(m);
  }

  const byItem = new Map();
  for (const m of effective) {
    if (!byItem.has(m.inventory_item_id)) byItem.set(m.inventory_item_id, []);
    byItem.get(m.inventory_item_id).push(m);
  }

  // Exempt-pool pass — exempt (no-TP) stock is tracked separately per item
  // and consumed FIRST by outbound movements, so excise registers only ever
  // show excise-tracked stock. m.exempt_out = portion of an 'out' movement
  // attributed to exempt stock; m.poolAfter = exempt stock on hand after
  // this movement. A stock_zero_reset adjustment wipes the pool too.
  for (const movs of byItem.values()) {
    let pool = 0;
    // Counter exempt — the share of the pool sitting on the counter.
    // Pulls move godown's exempt share to the counter (godown exempt =
    // premises exempt − counter exempt), returns give exempt back first.
    // Godown exempt is always pool − ctrPool, so every bucket resolves.
    let ctrPool = 0;
    // Physical on-hand, replayed in parallel — the 'tp' priority needs it to
    // know when the excise side is actually empty so the excess spills to
    // NTP (the register records the pool the bottle physically came from).
    // Seed from current_stock minus net movement deltas: baseline stock that
    // exists without a receipt/set movement (fixture seeds, legacy rows) is
    // still physically on hand and counts as TP — exempt stock only ever
    // enters through movements. Absolute stock_set/reset adjustments override
    // the seed at their own timestamp, so it only shapes the pre-set replay.
    const itemId = movs[0].inventory_item_id;
    const netDelta = movs.reduce((n, m) => n + (
      m.kind === 'receipt' || m.kind === 'sale_return' ? m.quantity :
      m.kind === 'sale' || m.kind === 'breakage' || m.kind === 'other_out' ? -m.quantity : 0), 0);
    let phys = itemMap ? (Number(itemMap.get(itemId)?.current_stock) || 0) - netDelta : 0;
    let priority = defPri; // house default — explicit markers override from their timestamp on
    for (const m of movs) {
      const rsn = (m.reason || '').toString().trim().toLowerCase();
      if (m.kind === 'receipt' || m.kind === 'sale_return') {
        phys += m.quantity;
        if (m.exempt) pool += m.quantity;
      } else if (m.kind === 'sale' || m.kind === 'breakage' || m.kind === 'other_out') {
        // 'clear_tp' drains excise-tracked stock only — bypasses the exempt
        // pool by explicit operator choice. NTP-first mode takes
        // min(pool, qty), so a dry NTP pool already spills the excess onto
        // TP automatically. TP-first mode now mirrors that: when the TP
        // side is physically exhausted (every bottle on hand is exempt),
        // the overage draws exempt stock instead of driving the TP book
        // negative while NTP sits untouched.
        // 'sale_ntp' (alt-register sales) is the mirror of 'clear_tp': the
        // WHOLE quantity is exempt-sourced — TP stock never moves for an
        // alt sale, regardless of balance or priority markers. If the NTP
        // pool is dry the pool goes negative — keeping NTP cover is the
        // operator's job. 'transfer_out' (inter-hotel transfer) follows the
        // same rule — NTP-only by client spec, negative allowed.
        let take;
        if (rsn === ALT_REASON || rsn === 'transfer_out') {
          take = m.quantity;
        } else if (rsn === 'clear_tp') {
          take = 0;
        } else if (priority === 'tp') {
          const tpAvail = Math.max(0, phys - pool); // TP stock = physical − exempt
          take = Math.min(pool, Math.max(0, m.quantity - tpAvail));
        } else {
          take = Math.min(pool, m.quantity);
        }
        m.exempt_out = take;
        pool -= take;
        phys -= m.quantity;
        // Exempt outs pour off the counter first — same convention the
        // bucket replay uses ('out' debits counter before godown).
        ctrPool = Math.max(0, ctrPool - take);
      } else if (m.kind === 'transfer') {
        // A pull's exempt share is capped by what the godown still holds
        // exempt (pool − ctrPool); returns hand exempt stock back first.
        if (m.movement_type === 'issue_to_counter') {
          const take = Math.min(m.quantity, Math.max(0, pool - ctrPool));
          m.pull_exempt = take;
          ctrPool += take;
        } else if (m.movement_type === 'return_to_store') {
          ctrPool = Math.max(0, ctrPool - m.quantity);
        }
      } else if (m.kind === 'adjustment') {
        if (rsn === 'stock_zero_reset') { pool = 0; phys = 0; }
        // Absolute stock sets with pool tagging — Opening Stock import and
        // set-stock editors can declare the set quantity as exempt (NTP) or
        // TP. NTP assigns the full set qty to the pool; TP opening stock
        // declares zero exempt (absolute set = whole physical is TP).
        // Plain 'stock_set' is neutral — menu-editor corrections shouldn't
        // silently reclassify whatever exempt stock was on hand.
        else if (rsn === 'opening_stock_ntp' || rsn === 'stock_set_ntp') { pool = m.quantity; phys = m.quantity; }
        else if (rsn === 'opening_stock' || rsn === 'stock_set_tp') { pool = 0; phys = m.quantity; }
        else if (rsn === 'stock_set') { phys = m.quantity; }
        // Priority markers — zero-qty ledger entries the operator writes to
        // switch which pool sales consume first, effective from this point
        // in the timeline (earlier movements keep their own attribution).
        else if (rsn === 'pool_tp_first') priority = 'tp';
        else if (rsn === 'pool_ntp_first') priority = 'ntp';
        // Pool reclass markers — written by inventory:markPool when on-hand
        // stock is re-tagged between pools (e.g. bottles issued to the
        // counter as NTP). Physical stock does not move; only the exempt
        // balance shifts, clamped to [0, phys] so the pool can never exceed
        // what's actually on hand.
        else if (rsn === 'mark_ntp') pool = Math.min(Math.max(0, pool + m.quantity), Math.max(0, phys));
        else if (rsn === 'mark_tp') pool = Math.max(0, pool - m.quantity);
      }
      // Counter exempt can never exceed the premises pool — the clamp
      // keeps absolute sets, resets and reclass markers consistent.
      ctrPool = Math.min(Math.max(0, ctrPool), Math.max(0, pool));
      m.ctrPoolAfter = ctrPool;
      m.poolAfter = pool;
    }
  }

  return { effective, excluded, byItem };
}

// Per-item dataset slice — same loaders and classification as the full
// build, filtered to one item. openingPourCorrection only needs one item's
// itemMap entry + byItem list, so the write path no longer pays for a full
// replay on every stock operation.
function buildExciseItemSlice(db, itemId) {
  const items = all(db, `
    SELECT id, name, category, excise_class, origin, bottle_size_ml, current_stock, scm_item_code
    FROM inventory_items
    WHERE is_liquor = 1 AND id = ?
    ORDER BY name
  `, [itemId]);
  items.forEach((i) => {
    i.bottle_size_ml = Number(i.bottle_size_ml) || 750;
    i.current_stock = Number(i.current_stock) || 0;
    i.section = sectionFor(i);
  });
  const itemMap = new Map(items.map((i) => [i.id, i]));
  // Reversal rows sit on the same item as the movement they cancel — the
  // exclusion set can be item-scoped too.
  const reversedOriginalIds = new Set(
    all(db, `SELECT DISTINCT related_movement_id AS id FROM stock_movements
             WHERE is_reversal = 1 AND related_movement_id IS NOT NULL
               AND inventory_item_id = ?`, [itemId])
      .map((r) => r.id)
  );
  const movements = loadMovements(db, 'sm.inventory_item_id = ?', [itemId]);
  const { byItem } = annotateMovements(movements, reversedOriginalIds, poolDefault(db), itemMap);
  return { itemMap, byItem };
}

function buildExciseDataset(db) {
  const items = all(db, `
    SELECT id, name, category, excise_class, origin, bottle_size_ml, current_stock, scm_item_code
    FROM inventory_items
    WHERE is_liquor = 1
    ORDER BY name
  `);
  items.forEach((i) => {
    i.bottle_size_ml = Number(i.bottle_size_ml) || 750;
    i.current_stock = Number(i.current_stock) || 0;
    i.section = sectionFor(i);
  });
  const itemMap = new Map(items.map((i) => [i.id, i]));

  // Reversal pairs: the reversal row has is_reversal=1 and related_movement_id
  // pointing at the original. Exclude BOTH — a cancelled transaction must not
  // appear as a sale, a receipt, or anything else.
  const reversedOriginalIds = new Set(
    all(db, `SELECT DISTINCT related_movement_id AS id FROM stock_movements
             WHERE is_reversal = 1 AND related_movement_id IS NOT NULL`)
      .map((r) => r.id)
  );

  const movements = loadMovements(db, 'sm.inventory_item_id IN (SELECT id FROM inventory_items WHERE is_liquor = 1)');
  const { effective, excluded, byItem } = annotateMovements(movements, reversedOriginalIds, poolDefault(db), itemMap);

  // Data-quality warnings (surfaced in UI + reports; never silently fixed)
  const unclassified = items.filter((i) => i.section.key === 'unclassified')
    .map((i) => ({ id: i.id, name: i.name, category: i.category }));
  const adjustments = effective.filter((m) => m.kind === 'adjustment').length;
  const otherOuts = effective.filter((m) => m.kind === 'other_out').length;
  // Bottle sizes that don't exist on the section grid — nearestSize() snaps
  // them to the closest column, which the inspector should know about.
  const sizeMismatches = items.filter((i) => !i.section.grid.includes(i.bottle_size_ml))
    .map((i) => ({ id: i.id, name: i.name, bottle_size_ml: i.bottle_size_ml, section: i.section.label }));

  return {
    items, itemMap, movements: effective, byItem, excluded,
    warnings: { unclassified, adjustments, other_outs: otherOuts, size_mismatches: sizeMismatches, excluded_movements: excluded.length },
  };
}

// ---------------------------------------------------------------------------
// Stock math — all derived from the effective dataset.
// closing(item, date) = current_stock − net effective movements after date.
// Transfers are stock-neutral; adjustments are not delta-quantifiable
// (documented limitation — counted in warnings).
// ---------------------------------------------------------------------------

function closingAt(dataset, item, date) {
  const movs = dataset.byItem.get(item.id) || [];
  let netAfter = 0;
  for (const m of movs) {
    if (m.move_date <= date) continue;
    if (m.kind === 'transfer' || m.kind === 'adjustment' || m.kind === 'opening_pour') continue;
    netAfter += (m.movement_type === 'in' ? 1 : -1) * m.quantity;
  }
  return item.current_stock - netAfter;
}

// Exempt stock on hand at a date = poolAfter of the last movement <= date.
function exemptOnHand(dataset, item, date) {
  const movs = dataset.byItem.get(item.id) || [];
  let pool = 0;
  for (const m of movs) {
    if (m.move_date > date) break;
    pool = m.poolAfter ?? pool;
  }
  return pool;
}

// Excise-visible closing = physical closing minus exempt stock on hand.
function exciseClosingAt(dataset, item, date) {
  return closingAt(dataset, item, date) - exemptOnHand(dataset, item, date);
}

// Whole-bottle ledger — client rule: a bottle is "sold" for excise only when
// its cumulative poured ml reaches the full bottle size (pegs accumulate
// across days/periods). Cumulative sale ml is tracked in INTEGER ml so the
// floor math is exact — no float dust from fractional-bottle quantities.
function cumSaleMl(dataset, item, date) {
  const movs = dataset.byItem.get(item.id) || [];
  const sizeMl = Number(item.bottle_size_ml) || 1;
  let ml = 0;
  for (const m of movs) {
    if (m.move_date > date) break; // movements are date-ordered
    if (m.kind === 'sale' || m.kind === 'opening_pour') {
      // opening_pour quantity is a SIGNED bottle-fraction correction that
      // seeds the open bottle's already-poured ml at stock-entry time.
      ml += Math.round((m.quantity - (m.exempt_out || 0)) * sizeMl);
    } else if (m.kind === 'sale_return') {
      // Returned pegs/cases restore the pour baseline — whole-bottle sales
      // math counts only what actually stayed sold.
      ml -= Math.round(m.quantity * sizeMl);
    } else if (m.kind === 'adjustment'
      && (m.reason || '').toString().trim().toLowerCase() === 'stock_zero_reset') {
      ml = 0; // zero-reset wipes the pour baseline too
    }
  }
  return ml;
}

// Signed ml correction aligning the opening-pour seed with the item's current
// fractional stock. The ledger target is: already-reported whole bottles
// (floor of cumulative ml) + poured ml of the current open bottle
// (size − remaining). Returns { correction_ml, bottle_size_ml } — the IPC
// layer writes it as an opening_pour movement when non-zero.
function openingPourCorrection(db, itemId) {
  const ds = buildExciseItemSlice(db, itemId); // per-item replay, not the full dataset
  const item = ds.itemMap.get(itemId);
  if (!item) return { correction_ml: 0, bottle_size_ml: 0 };
  const sizeMl = Number(item.bottle_size_ml) || 1;
  const cum = cumSaleMl(ds, item, '9999-12-31');
  const stock = Number(item.current_stock) || 0;
  const frac = stock - Math.floor(stock);
  const openPouredMl = frac > 0.0005 ? sizeMl - Math.round(frac * sizeMl) : 0;
  const target = Math.floor(cum / sizeMl) * sizeMl + openPouredMl;
  return { correction_ml: target - cum, bottle_size_ml: sizeMl };
}

function bucketsForRange(dataset, item, from, to) {
  const movs = (dataset.byItem.get(item.id) || [])
    .filter((m) => m.move_date >= from && m.move_date <= to);
  let receipts = 0, sales = 0, breakage = 0, otherOut = 0, exemptIn = 0;
  const tps = [];
  const purchaseDetails = [];
  const pegMap = new Map();
  for (const m of movs) {
    if (m.kind === 'receipt' || m.kind === 'sale_return') {
      if (m.exempt) { exemptIn += m.quantity; continue; }
      receipts += m.quantity;
      if (m.tp_number) tps.push(String(m.tp_number).trim());
      if (m.reference_type === 'purchase') {
        purchaseDetails.push({
          tp_number: m.tp_number, tp_date: m.tp_date,
          invoice_number: m.invoice_number, supplier_name: m.supplier_name,
          quantity: m.quantity,
        });
      }
    } else if (m.kind === 'sale') {
      // Only the excise-tracked portion counts — exempt stock is consumed
      // first, so part or all of this sale may be exempt-sourced.
      const exciseQty = m.quantity - (m.exempt_out || 0);
      sales += exciseQty;
      const peg = Number(m.bill_peg_size_ml) || Number(item.bottle_size_ml);
      const cur = pegMap.get(peg) || { peg_size_ml: peg, total_pegs: 0, total_ml: 0 };
      const qty = (Number(m.bill_item_qty) || 0) * (m.quantity > 0 ? exciseQty / m.quantity : 0);
      cur.total_pegs += qty;
      cur.total_ml += qty * peg;
      pegMap.set(peg, cur);
    } else if (m.kind === 'breakage') {
      breakage += m.quantity - (m.exempt_out || 0);
    } else if (m.kind === 'other_out') {
      otherOut += m.quantity - (m.exempt_out || 0);
    }
  }
  // Whole-bottle reporting — `sales` (raw fractional) is converted to whole
  // bottles completed inside [from,to] via the cumulative-ml ledger.
  // pending_fraction = the open bottle's poured share (UI annotation only).
  // opening/closing are whole bottles via ceil below, so opening = prior
  // register closing by construction — it carries into the next period.
  const sizeMl = Number(item.bottle_size_ml) || 1;
  const before = dayBefore(from);
  const cumTo = cumSaleMl(dataset, item, to);
  const cumBefore = cumSaleMl(dataset, item, before);
  const salesWhole = Math.floor(cumTo / sizeMl) - Math.floor(cumBefore / sizeMl);
  const pendingTo = (cumTo % sizeMl) / sizeMl;
  const pendingBefore = (cumBefore % sizeMl) / sizeMl;
  // Whole-bottle stock columns — client rule: the register only ever counts
  // FULL bottles. A partially-poured open bottle still counts as 1 (ceil),
  // so opening/closing are always integers and fractions never print. The
  // pending floor matters when physical reconstruction is blind (e.g. a
  // stock_zero_reset adjustment isn't delta-quantified): the ledger says a
  // poured bottle exists → the books show 1. Negatives stay negative (away
  // from zero) so over-sale data errors still flag red.
  const wholeBottles = (v, pending) => {
    const n = Number(v) || 0;
    const w = n >= 0 ? Math.ceil(n - 1e-9) : -Math.ceil(-n - 1e-9);
    return w < 0 ? w : Math.max(w, pending > 0.0005 ? 1 : 0);
  };
  const closing = wholeBottles(exciseClosingAt(dataset, item, to), pendingTo);
  const opening = wholeBottles(exciseClosingAt(dataset, item, before), pendingBefore);
  return {
    opening, receipts, sales: salesWhole, breakage, otherOut, exemptIn, closing,
    sales_raw: sales, pending_fraction: pendingTo,
    physical_closing: round3(exciseClosingAt(dataset, item, to)),
    tps: [...new Set(tps.filter(Boolean))],
    purchase_details: purchaseDetails,
    sales_breakdown: [...pegMap.values()].filter((p) => p.total_ml > 0),
  };
}

// A brand earns a register row only when it holds stock or moved during the
// period. All-zero rows are dead catalog entries — Maharashtra FLR-3A / SCM
// practice requires opening balance for every brand *holding stock*, not for
// brands with nothing on the books.
function hasActivity(b) {
  const nz = (v) => Math.abs(Number(v) || 0) >= 0.0005;
  // exemptIn is intentionally excluded: an item whose only movement is
  // exempt (no-TP) stock stays invisible on the excise register. exempt_in
  // still shows on rows that have real excise-tracked activity.
  return nz(b.opening) || nz(b.receipts) || nz(b.sales)
    || nz(b.breakage) || nz(b.otherOut) || nz(b.closing);
}

// ---------------------------------------------------------------------------
// FL-3A daily register
// ---------------------------------------------------------------------------

function getDailyRegisterData(db, date, filter) {
  const ds = buildExciseDataset(db);
  const keys = resolveSectionKeys(filter);
  const items = keys ? ds.items.filter((i) => keys.has(i.section.key)) : ds.items;
  const register = items
    .map((item) => ({ item, b: bucketsForRange(ds, item, date, date) }))
    .filter(({ b }) => hasActivity(b))
    .map(({ item, b }) => {
    const grid = item.section.grid;
    const col = nearestSize(item.bottle_size_ml, grid);
    const buckets = {
      opening: blankSizeMap(grid), receipts: blankSizeMap(grid),
      sales: blankSizeMap(grid), closing: blankSizeMap(grid),
    };
    if (col) {
      buckets.opening[col] = b.opening;
      buckets.receipts[col] = b.receipts;
      buckets.sales[col] = b.sales;
      buckets.closing[col] = b.closing;
    }
    return {
      brand_id: item.id,
      brand_name: stripSizeFromName(item.name, item.bottle_size_ml),
      category: item.category,
      excise_class: item.excise_class,
      origin: item.origin,
      section_key: item.section.key,
      bottle_size_ml: item.bottle_size_ml,
      opening_stock: round3(b.opening),
      purchased_today: round3(b.receipts),
      sold_today: round3(b.sales),
      sold_today_raw: round3(b.sales_raw),
      pending_fraction: round3(b.pending_fraction),
      closing_stock: round3(b.closing),
      breakage_today: round3(b.breakage),
      other_out_today: round3(b.otherOut),
      exempt_in_today: round3(b.exemptIn),
      purchase_details: b.purchase_details,
      sales_breakdown: b.sales_breakdown,
      buckets,
    };
  });
  return {
    date, register, warnings: ds.warnings, generated_at: new Date().toISOString(),
    sections: SECTION_DEFS.map((s) => ({ key: s.key, label: s.label, grid: s.grid })),
    section_options: populatedSectionGroups(ds),
    active_filter: filter || 'all',
  };
}

// ---------------------------------------------------------------------------
// SCM portal — "Multiple Sales Entry" bulk-upload file.
// Rows use the SAME daily sales buckets as FL-3A (excise-tracked bottle
// equivalents, pegs converted, exempt pool excluded) so what the operator
// uploads equals what the register shows. Brand/size strings come verbatim
// from scm_code_map — the portal's own labels, not reconstructed ones.
// ---------------------------------------------------------------------------

function getScmSalesFileData(db, date) {
  const ds = buildExciseDataset(db);
  const codeMap = new Map();
  try {
    all(db, 'SELECT code, brand, size_label FROM scm_code_map')
      .forEach((r) => codeMap.set(String(r.code || '').trim(), r));
  } catch (e) { /* table may not exist yet on very old DBs */ }

  const rows = [];
  const missing = [];
  for (const item of ds.items) {
    const b = bucketsForRange(ds, item, date, date);
    const sold = round3(b.sales);
    if (!sold || sold <= 0) continue;
    const code = String(item.scm_item_code || '').trim();
    if (!code) {
      missing.push({ id: item.id, name: item.name, display_name: item.display_name || null, bottle_size_ml: item.bottle_size_ml, sold });
      continue;
    }
    const m = codeMap.get(code) || {};
    rows.push({
      code,
      brand: m.brand || item.name,
      size_label: m.size_label || (item.bottle_size_ml ? `${item.bottle_size_ml} ML` : ''),
      label_verbatim: !!m.code,
      sold_bottles: sold,
      item_name: item.name,
    });
  }
  rows.sort((a, b) => a.brand.localeCompare(b.brand));
  return { date, rows, missing, generated_at: new Date().toISOString() };
}

function round3(n) { return parseFloat(Number(n || 0).toFixed(3)); }

// ---------------------------------------------------------------------------
// FL-3 period register ("chatai") — date rows × classification sections
// ---------------------------------------------------------------------------

function getChataiData(db, fromDate, toDate, filter) {
  const ds = buildExciseDataset(db);
  const keys = resolveSectionKeys(filter);
  const defs = keys ? SECTION_DEFS.filter((s) => keys.has(s.key)) : SECTION_DEFS;
  const days = dateRange(fromDate, toDate);
  const sections = defs.map((sec) => {
    const items = ds.items.filter((i) => i.section.key === sec.key);
    if (items.length === 0) return null;
    const dayRows = days.map((d) => {
      const opening = blankSizeMap(sec.grid);
      const receipts = blankSizeMap(sec.grid);
      const sales = blankSizeMap(sec.grid);
      const closing = blankSizeMap(sec.grid);
      const tps = [];
      for (const item of items) {
        const b = bucketsForRange(ds, item, d, d);
        const col = nearestSize(item.bottle_size_ml, sec.grid);
        if (col) {
          opening[col] += b.opening;
          receipts[col] += b.receipts;
          sales[col] += b.sales;
          closing[col] += b.closing;
        }
        tps.push(...b.tps);
      }
      return {
        date: d,
        tp: [...new Set(tps)].join(' / '),
        opening, receipts, sales, closing,
        bulk_litres: null, // official field — no draught/cask data; stays blank
      };
    });
    const totalReceipts = blankSizeMap(sec.grid);
    const totalSales = blankSizeMap(sec.grid);
    dayRows.forEach((r) => {
      sec.grid.forEach((s) => {
        totalReceipts[s] += r.receipts[s];
        totalSales[s] += r.sales[s];
      });
    });
    return {
      key: sec.key, label: sec.label, sizes: sec.grid,
      days: dayRows, total_receipts: totalReceipts, total_sales: totalSales,
    };
  }).filter(Boolean);
  return {
    from_date: fromDate, to_date: toDate, sections, warnings: ds.warnings,
    section_options: populatedSectionGroups(ds), active_filter: filter || 'all',
    generated_at: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Month-wise statement (classification → brand → size)
// ---------------------------------------------------------------------------

function getMonthlyStatementData(db, year, month) {
  const ds = buildExciseDataset(db);
  const { from, to } = monthRange(year, month);
  const statement = ds.items
    .map((item) => ({ item, b: bucketsForRange(ds, item, from, to) }))
    .filter(({ b }) => hasActivity(b))
    .map(({ item, b }) => {
    return {
      brand_id: item.id,
      brand_name: stripSizeFromName(item.name, item.bottle_size_ml),
      category: item.category,
      excise_class: item.excise_class,
      origin: item.origin,
      section_key: item.section.key,
      section_label: item.section.label,
      bottle_size_ml: item.bottle_size_ml,
      opening_stock: round3(b.opening),
      total_purchased: round3(b.receipts),
      total_sold: round3(b.sales),
      breakage: round3(b.breakage),
      closing_stock: round3(b.closing),
    };
  });
  // Group by excise section (register order), brand name within — the
  // on-screen table emits a section header whenever the label changes.
  const secOrder = new Map(SECTION_DEFS.map((s, i) => [s.key, i]));
  statement.sort((a, b) =>
    (secOrder.get(a.section_key) ?? 99) - (secOrder.get(b.section_key) ?? 99)
    || String(a.brand_name).localeCompare(String(b.brand_name)));
  const monthName = new Date(year, month - 1, 1).toLocaleString('en-IN', { month: 'long', year: 'numeric' });
  return { year, month, month_name: monthName, statement, warnings: ds.warnings, generated_at: new Date().toISOString() };
}

// ---------------------------------------------------------------------------
// Litre-wise monthly — SUPPLEMENTARY MANAGEMENT REPORT (not a statutory form)
// ---------------------------------------------------------------------------

function getLitreStatementData(db, year, month) {
  const ds = buildExciseDataset(db);
  const { from, to } = monthRange(year, month);
  const sections = SECTION_DEFS.map((sec) => {
    const items = ds.items.filter((i) => i.section.key === sec.key);
    if (items.length === 0) return null;
    const rows = items
      .map((item) => ({ item, b: bucketsForRange(ds, item, from, to) }))
      .filter(({ b }) => hasActivity(b))
      .map(({ item, b }) => {
      const ml = Number(item.bottle_size_ml) || 0;
      return {
        brand_id: item.id,
        brand_name: stripSizeFromName(item.name, item.bottle_size_ml),
        bottle_size_ml: item.bottle_size_ml,
        opening_litres: round3((b.opening * ml) / 1000),
        receipt_litres: round3((b.receipts * ml) / 1000),
        sale_litres: round3((b.sales * ml) / 1000),
        closing_litres: round3((b.closing * ml) / 1000),
      };
    });
    if (rows.length === 0) return null;
    const totals = rows.reduce((a, r) => ({
      opening_litres: a.opening_litres + r.opening_litres,
      receipt_litres: a.receipt_litres + r.receipt_litres,
      sale_litres: a.sale_litres + r.sale_litres,
      closing_litres: a.closing_litres + r.closing_litres,
    }), { opening_litres: 0, receipt_litres: 0, sale_litres: 0, closing_litres: 0 });
    Object.keys(totals).forEach((k) => { totals[k] = round3(totals[k]); });
    return { key: sec.key, label: sec.label, rows, totals };
  }).filter(Boolean);
  const monthName = new Date(year, month - 1, 1).toLocaleString('en-IN', { month: 'long', year: 'numeric' });
  return { year, month, month_name: monthName, sections, warnings: ds.warnings, generated_at: new Date().toISOString() };
}

// ---------------------------------------------------------------------------
// FLR-4 monthly return — client's expanded matrix
// ---------------------------------------------------------------------------

function getFLR4Data(db, year, month) {
  const ds = buildExciseDataset(db);
  const { from, to } = monthRange(year, month);
  const fyStart = fyStartFor(year, month);

  // Column list: one per group×size (+ single cols for bitters/rem)
  const columns = [];
  for (const g of FLR4_GROUPS) {
    if (g.sizes) {
      g.sizes.forEach((s) => columns.push({ key: `${g.key}_${s}`, label: String(s), parent: g.parent, sub: g.sub, group: g.parent, groupKey: g.key, size: s }));
    } else {
      columns.push({ key: g.key, label: g.parent, parent: g.parent, sub: null, group: g.parent, groupKey: g.key, size: null });
    }
  }

  // item → column key
  const unmapped = [];
  function columnFor(item) {
    const g = FLR4_GROUPS.find((x) => x.cls === (item.excise_class || '').toString().trim().toLowerCase()
      && (x.origin === null || x.origin === ((item.origin || '').toString().trim().toLowerCase() === 'imp' ? 'imp' : 'im')));
    if (!g) return null;
    if (!g.sizes) return g.key; // bitters single column
    const col = nearestSize(item.bottle_size_ml, g.sizes);
    if (!col) { unmapped.push(item.name); return null; }
    return `${g.key}_${col}`;
  }

  const rowValues = () => { const v = {}; columns.forEach((c) => { v[c.key] = 0; }); return v; };
  const opening = rowValues(), received = rowValues(), receivedApr = rowValues();
  const soldMonth = rowValues(), soldApr = rowValues(), breakages = rowValues(), closing = rowValues();

  for (const item of ds.items) {
    const key = columnFor(item);
    if (!key) continue;
    const mb = bucketsForRange(ds, item, from, to);
    const ab = bucketsForRange(ds, item, fyStart, to);
    opening[key] += mb.opening;
    received[key] += mb.receipts;
    receivedApr[key] += ab.receipts;
    soldMonth[key] += mb.sales;
    soldApr[key] += ab.sales;
    breakages[key] += mb.breakage;
    closing[key] += mb.closing;
  }

  const total = rowValues();
  columns.forEach((c) => { total[c.key] = opening[c.key] + received[c.key]; });

  const hasBreakage = columns.some((c) => breakages[c.key] !== 0);
  // Row labels + zero-display match the client document (dipak monthly.pdf):
  // balance rows (opening/total/closing) print 0; flow rows stay blank when 0.
  const rows = [
    { key: 'opening', label: 'Opening Balance of the Beginning of the Month', values: opening, showZero: true },
    { key: 'received', label: 'Received During The Month', values: received, showZero: false },
    { key: 'total', label: 'Total:-', values: total, showZero: true },
    { key: 'received_apr', label: 'Received From the 1st April to end of the Current of Month', values: receivedApr, showZero: false },
    { key: 'sold_month', label: '* Permit Holder Sold # Non-Permit Holder during the Current Month', values: soldMonth, showZero: false },
    { key: 'sold_corresponding', label: '* Permit Holder Sold # Non-Permit Holder during the Corresponding Month', values: null, showZero: false }, // client-software addition — intentionally blank
    { key: 'sold_apr', label: '* Permit Holder Sold # Non-Permit Holder during 1st April to end of Current Month', values: soldApr, showZero: false },
    { key: 'breakages', label: 'Breakages and Uttage During the Current Month', values: hasBreakage ? breakages : null, showZero: false }, // blank unless real breakage data
    { key: 'closing', label: 'Closing Balance at the end of Current Month', values: closing, showZero: true },
  ];

  const monthName = new Date(year, month - 1, 1).toLocaleString('en-IN', { month: 'long', year: 'numeric' });
  return {
    year, month, month_name: monthName, fy_start: fyStart,
    columns, rows, warnings: { ...ds.warnings, unmapped_sizes: unmapped },
    generated_at: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// PDF HTML builders (offline, printToPDF)
// ---------------------------------------------------------------------------

const PDF_CSS = `
  @page { size: A4 landscape; margin: 7mm; }
  body { font-family: 'Times New Roman', serif; font-size: 9px; color: #111; margin: 0; }
  .header { text-align: center; line-height: 1.15; margin-bottom: 4px; }
  .form-title { font-size: 15px; font-weight: 700; }
  .shop-title { font-size: 17px; font-weight: 700; margin-top: 1px; }
  .licence-line { font-size: 12px; font-weight: 700; margin-top: 1px; }
  .addr-line { font-size: 10px; }
  .meta-line { width: 100%; border-collapse: collapse; margin-bottom: 3px; }
  .meta-line td { padding: 0 2px; font-size: 10px; }
  .right { text-align: right; }
  .main { width: 100%; border-collapse: collapse; table-layout: fixed; }
  .main th, .main td { border: 0.8px solid #111; padding: 1px 2px; text-align: center; font-size: 8px; }
  .main thead th { font-weight: 700; }
  .group { font-size: 7px; text-transform: uppercase; }
  .size { font-size: 7px; }
  .brand { text-align: left !important; width: 110px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .tp { width: 40px; font-size: 7px; }
  .num { text-align: right !important; font-family: 'Courier New', monospace; padding-right: 3px !important; }
  .sec-row td { border-top-width: 1.2px; font-weight: 700; }
  .total-row td { border-top-width: 1.2px; font-weight: 700; }
  .footer { margin-top: 6px; font-size: 9px; display: flex; justify-content: space-between; }
  .sig { margin-top: 14px; font-size: 10px; text-align: right; }
  .nb { font-size: 8px; font-style: italic; margin-top: 4px; }
  /* Client register header — bordered 3-column bar (name | licence | address)
     with a report-of + date-range row underneath (brandwise/chatai PDFs). */
  .hbox { width: 100%; border-collapse: collapse; margin-bottom: 0; }
  .hbox td { border: 0.8px solid #111; padding: 2px 4px; font-size: 10px; vertical-align: top; }
  .hbox .h-name { font-size: 13px; font-weight: 700; width: 30%; }
  .hbox .h-lic { text-align: center; font-size: 11px; font-weight: 700; width: 30%; }
  .hbox .h-addr { text-align: right; font-size: 9px; width: 40%; }
  .hbox .h-report { font-size: 11px; font-weight: 700; }
  .hbox .h-date { text-align: right; font-size: 10px; font-weight: 700; white-space: nowrap; }
  /* Register-book pagination: each section starts on a fresh sheet so
     front-back (duplex) printing never splits a section across a page turn.
     thead repeats automatically when a section itself spans pages. */
  .sheet + .sheet { page-break-before: always; }
  .main tr { page-break-inside: avoid; }
  .main thead { display: table-header-group; }
`;

// Client document header — repeated above EVERY section table exactly like
// the source PDFs (HOTEL DEEPAK | licence | address / REPORT OF: | dates).
function pdfHeaderBlock(meta, reportOf, dateLine) {
  const lic = meta.licenceNumber
    ? `${escapeHtml(meta.licenceType)} - ${escapeHtml(meta.licenceNumber)}`
    : '';
  return `
  <table class="hbox"><tr>
    <td class="h-name">${escapeHtml(meta.restaurantName.toUpperCase())}</td>
    <td class="h-lic">${lic}</td>
    <td class="h-addr">${escapeHtml(meta.address)}${meta.district ? `, Dist. ${escapeHtml(meta.district)}` : ''}</td>
  </tr><tr>
    <td colspan="2" class="h-report">${escapeHtml(reportOf)}</td>
    <td class="h-date">${escapeHtml(dateLine)}</td>
  </tr></table>`;
}

function sizeCells(map, sizes, cls = 'num') {
  return sizes.map((s) => `<td class="${cls}">${fmtNum(map[s])}</td>`).join('');
}

// Zero-printing variant — client grids show 0 in every cell.
function sizeCells0(map, sizes, cls = 'num') {
  return sizes.map((s) => `<td class="${cls}">${fmtNum0(map[s])}</td>`).join('');
}

// --- FL-3A daily -----------------------------------------------------------

function buildDailyPdfHtml(meta, data) {
  const dateLine = `Date From:- ${fmtDate(data.date)}  To:-${fmtDate(data.date)}`;
  const sections = SECTION_DEFS.map((sec) => {
    const rows = data.register.filter((r) => r.section_key === sec.key);
    if (rows.length === 0) return '';
    const grid = sec.grid;
    const tot = { opening: blankSizeMap(grid), receipts: blankSizeMap(grid), sales: blankSizeMap(grid), closing: blankSizeMap(grid) };
    const body = rows.map((row) => {
      grid.forEach((s) => {
        tot.opening[s] += row.buckets.opening[s];
        tot.receipts[s] += row.buckets.receipts[s];
        tot.sales[s] += row.buckets.sales[s];
        tot.closing[s] += row.buckets.closing[s];
      });
      const tp = [...new Set(row.purchase_details.map((p) => (p.tp_number || '').trim()).filter(Boolean))].join(' / ') || '---';
      return `<tr>
        <td class="brand">${escapeHtml(row.brand_name)}</td>
        <td class="tp">${escapeHtml(tp)}</td>
        ${sizeCells0(row.buckets.opening, grid)}
        ${sizeCells0(row.buckets.receipts, grid)}
        ${sizeCells0(row.buckets.sales, grid)}
        ${sizeCells0(row.buckets.closing, grid)}
      </tr>`;
    }).join('');
    const heads = `
      <tr>
        <th rowspan="2" class="brand">Name</th>
        <th rowspan="2" class="tp">T.P.No.</th>
        <th colspan="${grid.length}" class="group">Opening Stock</th>
        <th colspan="${grid.length}" class="group">Receipt Stock</th>
        <th colspan="${grid.length}" class="group">Sale Stock</th>
        <th colspan="${grid.length}" class="group">Closing Stock</th>
      </tr>
      <tr>${grid.map((s) => `<th class="size">${sizeLabel(s)}</th>`).join('').repeat(4)}</tr>`;
    return `
      <div class="sheet">
      ${pdfHeaderBlock(meta, `FL -3A REPORT OF:  ${sec.label}`, dateLine)}
      <table class="main">
        <thead>${heads}</thead>
        <tbody>${body}
          <tr class="total-row">
            <td class="brand">Total:-  ${escapeHtml(sec.label)}</td><td class="tp"></td>
            ${sizeCells0(tot.opening, grid, 'num bold')}
            ${sizeCells0(tot.receipts, grid, 'num bold')}
            ${sizeCells0(tot.sales, grid, 'num bold')}
            ${sizeCells0(tot.closing, grid, 'num bold')}
          </tr>
        </tbody>
      </table></div>`;
  }).join('');

  return `<!doctype html><html><head><meta charset="utf-8"/><style>${PDF_CSS}</style></head><body>
    ${sections || '<div class="nb">No liquor items configured.</div>'}
    <div class="footer"><span>Software : HotelBarDost</span><span>Signature of the Licensee</span></div>
  </body></html>`;
}

// --- FL-3 period (chatai) ---------------------------------------------------

function buildChataiPdfHtml(meta, data) {
  const dateLine = `Date From:-${fmtDate(data.from_date)}  To:${fmtDate(data.to_date)}`;
  const sections = (data.sections || []).map((sec) => {
    const grid = sec.sizes;
    const heads = `
      <tr>
        <th rowspan="2" class="brand">Date</th>
        <th rowspan="2" class="tp">T.P.No.</th>
        <th colspan="${grid.length}" class="group">Opening Stock</th>
        <th colspan="${grid.length}" class="group">Receipt Stock</th>
        <th colspan="${grid.length}" class="group">Sale Stock</th>
        <th colspan="${grid.length}" class="group">Closing Stock</th>
      </tr>
      <tr>${grid.map((s) => `<th class="size">${sizeLabel(s)}</th>`).join('').repeat(4)}</tr>`;
    const body = sec.days.map((d) => `
      <tr>
        <td class="brand">${escapeHtml(fmtChataiDate(d.date))}</td>
        <td class="tp">${escapeHtml(d.tp || '---')}</td>
        ${sizeCells0(d.opening, grid)}
        ${sizeCells0(d.receipts, grid)}
        ${sizeCells0(d.sales, grid)}
        ${sizeCells0(d.closing, grid)}
      </tr>
      <tr>
        <td class="brand" style="font-size:7px">Bulk Litres</td>
        <td class="tp"></td>
        ${grid.map(() => '<td></td>').join('').repeat(4)}
      </tr>`).join('');
    return `
      <div class="sheet">
      ${pdfHeaderBlock(meta, `FL -3  [ See Rule 15[1]] REPORT      ${sec.label}`, dateLine)}
      <table class="main">
        <thead>${heads}</thead>
        <tbody>${body}
          <tr class="total-row">
            <td class="brand">Total:-</td><td class="tp"></td>
            ${grid.map(() => '<td></td>').join('')}
            ${sizeCells0(sec.total_receipts, grid, 'num bold')}
            ${sizeCells0(sec.total_sales, grid, 'num bold')}
            ${grid.map(() => '<td></td>').join('')}
          </tr>
        </tbody>
      </table></div>`;
  }).join('');

  return `<!doctype html><html><head><meta charset="utf-8"/><style>${PDF_CSS}</style></head><body>
    ${sections || '<div class="nb">No liquor items configured.</div>'}
    <div class="footer"><span>Software : HotelBarDost</span><span>Signature of the Licensee</span></div>
  </body></html>`;
}

// --- Month-wise -------------------------------------------------------------

function buildMonthlyPdfHtml(meta, data) {
  const sections = SECTION_DEFS.map((sec) => {
    const rows = data.statement.filter((r) => r.section_key === sec.key);
    if (rows.length === 0) return '';
    const body = rows.map((r, i) => `<tr>
      <td class="num">${i + 1}</td>
      <td class="brand">${escapeHtml(r.brand_name)}</td>
      <td class="num">${escapeHtml(r.bottle_size_ml)} ml</td>
      <td class="num">${fmtNum(r.opening_stock) || '0'}</td>
      <td class="num">${fmtNum(r.total_purchased) || '0'}</td>
      <td class="num">${fmtNum(r.total_sold) || '0'}</td>
      <td class="num">${fmtNum(r.closing_stock) || '0'}</td>
    </tr>`).join('');
    return `
      <div class="sheet">
      ${pdfHeaderBlock(meta, `MONTH-WISE STATEMENT OF FOREIGN LIQUOR — ${sec.label}`, `Month of: ${data.month_name}`)}
      <table class="main">
        <thead><tr>
          <th style="width:30px">Sr</th><th class="brand">Brand</th><th style="width:60px">Size</th>
          <th>Opening</th><th>Received</th><th>Sold</th><th>Closing</th>
        </tr></thead>
        <tbody>${body}</tbody>
      </table></div>`;
  }).join('');

  return `<!doctype html><html><head><meta charset="utf-8"/><style>${PDF_CSS}</style></head><body>
    ${sections || '<div class="nb">No liquor items configured.</div>'}
    <div class="footer"><span>Software : HotelBarDost</span><span>Signature of the Licensee</span></div>
  </body></html>`;
}

// --- Litre-wise (management summary — NOT a statutory form) -----------------

function buildLitrePdfHtml(meta, data) {
  const sections = (data.sections || []).map((sec) => {
    const body = sec.rows.map((r, i) => `<tr>
      <td class="num">${i + 1}</td>
      <td class="brand">${escapeHtml(r.brand_name)}</td>
      <td class="num">${escapeHtml(r.bottle_size_ml)} ml</td>
      <td class="num">${r.opening_litres.toFixed(3)}</td>
      <td class="num">${r.receipt_litres.toFixed(3)}</td>
      <td class="num">${r.sale_litres.toFixed(3)}</td>
      <td class="num">${r.closing_litres.toFixed(3)}</td>
    </tr>`).join('');
    return `
      <div class="sheet">
      ${pdfHeaderBlock(meta, `LITRE-WISE MONTHLY SUMMARY — ${sec.label}`, `Month of: ${data.month_name}`)}
      <table class="main">
        <thead><tr>
          <th style="width:30px">Sr</th><th class="brand">Brand</th><th style="width:60px">Size</th>
          <th>Opening (L)</th><th>Receipts (L)</th><th>Sales (L)</th><th>Closing (L)</th>
        </tr></thead>
        <tbody>${body}
          <tr class="total-row"><td></td><td class="brand">Total</td><td></td>
            <td class="num bold">${sec.totals.opening_litres.toFixed(3)}</td>
            <td class="num bold">${sec.totals.receipt_litres.toFixed(3)}</td>
            <td class="num bold">${sec.totals.sale_litres.toFixed(3)}</td>
            <td class="num bold">${sec.totals.closing_litres.toFixed(3)}</td>
          </tr>
        </tbody>
      </table></div>`;
  }).join('');

  return `<!doctype html><html><head><meta charset="utf-8"/><style>${PDF_CSS}</style></head><body>
    <div class="nb"><strong>Management Summary — Not a Prescribed Excise Form.</strong> Bulk-litre equivalents of bottle stock (qty × bottle ml ÷ 1000).</div>
    ${sections || '<div class="nb">No liquor items configured.</div>'}
    <div class="footer"><span>Software : HotelBarDost</span><span>Signature of the Licensee</span></div>
  </body></html>`;
}

// --- FLR-4 ------------------------------------------------------------------

function buildFlr4PdfHtml(meta, data) {
  const cols = data.columns;
  // 4-row client header: parent (Spirits/Wine/…) > sub (Imported/Indian Made)
  // > No.of Bottles > size ml. Built from FLR4_GROUPS so the structure is
  // identical to the source document even when a group has no data.
  const parents = [];
  for (const g of FLR4_GROUPS) {
    let p = parents.find((x) => x.label === g.parent);
    if (!p) { p = { label: g.parent, span: 0, subs: [] }; parents.push(p); }
    const n = g.sizes ? g.sizes.length : 1;
    p.span += n;
    p.subs.push({ label: g.sub, span: n, sizes: g.sizes, single: !g.sizes });
  }
  const r1 = `<th rowspan="4" class="brand" style="width:150px">Particulars</th>` +
    parents.map((p) => p.subs.length === 1 && p.subs[0].single
      ? `<th rowspan="4" class="group">${escapeHtml(p.label)}</th>`
      : `<th colspan="${p.span}" class="group">${escapeHtml(p.label)}</th>`).join('');
  const r2 = parents.flatMap((p) => p.subs.map((s) => {
    if (s.single) return '';
    if (s.label) return `<th colspan="${s.span}" class="group">${escapeHtml(s.label)}</th>`;
    return `<th colspan="${s.span}" rowspan="2" class="group">No.of Bottles</th>`;
  })).join('');
  const r3 = parents.flatMap((p) => p.subs.map((s) => {
    if (s.single || !s.label) return '';
    return `<th colspan="${s.span}" class="group">No.of Bottles</th>`;
  })).join('');
  const r4 = parents.flatMap((p) => p.subs.flatMap((s) => s.sizes
    ? s.sizes.map((z) => `<th class="size">${z} ml.</th>`)
    : [])).join('');
  const head = `<tr>${r1}</tr><tr>${r2}</tr><tr>${r3}</tr><tr>${r4}</tr>`;

  const body = data.rows.map((r) => `<tr>
    <td class="brand">${escapeHtml(r.label)}</td>
    ${cols.map((c) => `<td class="num">${r.values ? (r.showZero ? fmtNum0 : fmtNum)(r.values[c.key]) : ''}</td>`).join('')}
  </tr>`).join('');

  const mm = String(data.month).padStart(2, '0');
  const lastDay = new Date(data.year, data.month, 0).getDate();
  const monthYear = `${new Date(data.year, data.month - 1, 1).toLocaleString('en-IN', { month: 'long' })}-${data.year}`;

  return `<!doctype html><html><head><meta charset="utf-8"/><style>${PDF_CSS}
    .main td, .main th { font-size: 7px; }
    .flr4-nb { font-size: 8px; text-align: left; }
    .flr4-title { text-align: center; font-size: 14px; font-weight: 700; }
    .flr4-sub { text-align: center; font-size: 12px; font-weight: 700; margin: 2px 0 4px; }
    .fields { width: 100%; border-collapse: collapse; margin-bottom: 0; }
    .fields td { border: 0.8px solid #111; padding: 2px 4px; font-size: 10px; }
    .fields .lbl { width: 14%; }
    .fields .val { width: 36%; font-weight: 700; }
    .flr4-foot { width: 100%; border-collapse: collapse; }
    .flr4-foot td { border: 0.8px solid #111; padding: 2px 4px; font-size: 9px; }
  </style></head><body>
    <table class="flr4-foot" style="border:none"><tr>
      <td style="border:none" class="flr4-nb">N.B.:- No erasers are allowed. All Correction should be in Red ink.</td>
      <td style="border:none" class="flr4-title">Form F.L.R. 4<span style="font-size:9px">(See Rule 15[II])</span></td>
    </tr></table>
    <div class="flr4-sub">Monthly Return of Transactions of Foreign Liquor effected by Vendors, Hotels, Club Licensee</div>
    <table class="fields"><tr>
      <td class="lbl">Name of the Licensee</td><td class="val">${escapeHtml(meta.restaurantName.toUpperCase())}</td>
      <td class="lbl">Licence No.</td><td class="val">${meta.licenceNumber ? `${escapeHtml(meta.licenceType)}- ${escapeHtml(meta.licenceNumber)}` : ''}</td>
    </tr><tr>
      <td class="lbl">Address</td><td class="val">${escapeHtml(meta.address)}${meta.district ? `, Dist. ${escapeHtml(meta.district)}` : ''}</td>
      <td class="lbl">Month of:</td><td class="val">${escapeHtml(monthYear)}</td>
    </tr></table>
    <table class="main">
      <thead>${head}</thead>
      <tbody>${body}</tbody>
    </table>
    <table class="flr4-foot"><tr>
      <td style="width:60%">* Applicable to sale of Spirits, Wines and Fermented Liquors&nbsp;&nbsp;only<br/>
        # Applicable to Sale of Mild Liquors Only<br/>
        Date From:-${fmtDate(`${data.year}-${mm}-01`)}&nbsp;&nbsp;&nbsp;To:${fmtDate(`${data.year}-${mm}-${String(lastDay).padStart(2, '0')}`)}</td>
      <td style="vertical-align:bottom;text-align:right">Signature of Licensee or&nbsp;&nbsp;his&nbsp;&nbsp;Authorised Agents</td>
    </tr></table>
    <table class="flr4-foot" style="border:none;margin-top:2px"><tr>
      <td style="border:none" class="flr4-nb">N.B.:- No erasers are allowed. All Correction should be in Red ink.</td>
      <td style="border:none" class="flr4-title">Form F.L.R. 4<span style="font-size:9px">(See Rule 15[II])</span></td>
      <td style="border:none;text-align:right" class="flr4-nb">Software : HotelBarDost</td>
    </tr></table>
  </body></html>`;
}

// Per-brand TP / non-TP stock split — the same exempt-pool math the
// register uses, surfaced for the Bar Stock screen. physical =
// current_stock; non_tp = exempt pool on hand (capped at physical —
// TP-first sales can leave the ledger pool larger than bottles on hand);
// tp = the excise-tracked remainder. priority = which pool sales consume
// first right now (latest marker, default 'ntp').
//
// Cached per db handle — BarStock re-reads this on every load + its 60s
// tick, but the underlying build is a full movement replay. Every saveDb()
// call invalidates (any write can touch stock state); the TTL is a fallback
// so a missed invalidation self-heals rather than sticking forever.
const POOLS_CACHE_TTL_MS = 30000;
let poolsCache = { db: null, at: 0, data: null };
let linePoolsCache = { db: null, at: 0, data: null };
function invalidateStockPools() {
  poolsCache = { db: null, at: 0, data: null };
  linePoolsCache = { db: null, at: 0, data: null };
}

function getStockPools(db) {
  const now = Date.now();
  if (poolsCache.db === db && poolsCache.data && (now - poolsCache.at) < POOLS_CACHE_TTL_MS) {
    return poolsCache.data;
  }
  const ds = buildExciseDataset(db);
  const defPri = poolDefault(db);
  const data = ds.items.map((item) => {
    const physical = Number(item.current_stock) || 0;
    const nonTp = Math.min(exemptOnHand(ds, item, '9999-12-31'), Math.max(0, physical));
    // nonTp can be negative (over-drained alt/transfer sales — a real data
    // flag, kept visible); tp clamps against it so it can never exceed the
    // bottles physically on hand.
    const tp = Math.max(0, physical - Math.max(0, nonTp));
    let priority = defPri;
    for (const m of ds.byItem.get(item.id) || []) {
      const r = (m.reason || '').toString().trim().toLowerCase();
      if (r === 'pool_tp_first') priority = 'tp';
      else if (r === 'pool_ntp_first') priority = 'ntp';
    }
    return {
      inventory_item_id: item.id,
      name: item.name,
      bottle_size_ml: item.bottle_size_ml,
      physical: round3(physical),
      tp: round3(tp),
      non_tp: round3(nonTp),
      priority,
    };
  });
  poolsCache = { db, at: now, data };
  return data;
}

// Per-bill-line TP / non-TP source split — same exempt-pool attribution
// the registers use (m.exempt_out = NTP-sourced portion of a sale). Keyed
// by bill_item_id; qty/ntp are in stock units (bottles). Reversed
// (cancelled) movements are already excluded by annotateMovements.
function getSaleLinePools(db) {
  const now = Date.now();
  if (linePoolsCache.db === db && linePoolsCache.data && (now - linePoolsCache.at) < POOLS_CACHE_TTL_MS) {
    return linePoolsCache.data;
  }
  const ds = buildExciseDataset(db);
  const map = new Map();
  for (const m of ds.movements) {
    if (m.kind !== 'sale' || m.bill_item_id == null) continue;
    const cur = map.get(m.bill_item_id) || { qty: 0, ntp: 0 };
    cur.qty += m.quantity;
    cur.ntp += m.exempt_out || 0;
    map.set(m.bill_item_id, cur);
  }
  linePoolsCache = { db, at: now, data: map };
  return map;
}

module.exports = {
  SECTION_DEFS, FLR4_GROUPS, GRID_SPIRITS, GRID_STANDARD,
  escapeHtml, fmtNum, fmtNum0, fmtDate, fmtChataiDate, sizeLabel,
  buildExciseDataset, closingAt, bucketsForRange, openingPourCorrection, getStockPools, invalidateStockPools, getSaleLinePools, getScmSalesFileData,
  getDailyRegisterData, getChataiData, getMonthlyStatementData,
  getLitreStatementData, getFLR4Data, getExciseMeta,
  buildDailyPdfHtml, buildChataiPdfHtml, buildMonthlyPdfHtml,
  buildLitrePdfHtml, buildFlr4PdfHtml,
  monthRange, fyStartFor, dayBefore, dateRange, nearestSize, blankSizeMap,
};
