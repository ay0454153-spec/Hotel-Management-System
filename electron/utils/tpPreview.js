// electron/utils/tpPreview.js — pure TP preview enrichment.
// No Electron / no DB handle: takes plain row arrays, returns the enriched
// preview structure consumed by import:previewTP and the review UI.
// Row-status taxonomy (audit §24):
//   matched | new | ambiguous | size_mismatch | missing_data   (per line)
//   duplicate | new_supplier | ready                            (per purchase)
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

// ---------- matching ----------
function matchSupplier(suppliers, { scm_party_code, party_name }) {
  if (scm_party_code) {
    const r = suppliers.find((s) => s.scm_party_code === scm_party_code);
    if (r) return { id: r.id, name: r.name, scm_party_code: r.scm_party_code ?? null, by: 'scm_party_code' };
  }
  if (party_name) {
    const r = suppliers.find((s) => norm(s.name) === norm(party_name));
    if (r) return { id: r.id, name: r.name, scm_party_code: r.scm_party_code ?? null, by: 'name' };
  }
  return null;
}

function matchItem(items, { scm_item_code, item_name }) {
  const pick = (r, by) => ({
    id: r.id, name: r.name, bottle_size_ml: r.bottle_size_ml,
    store_stock: r.store_stock ?? null, counter_stock: r.counter_stock ?? null,
    category: r.category ?? null, is_liquor: r.is_liquor ?? null,
    scm_item_code: r.scm_item_code ?? null, by,
  });
  // Brand shells are display-only — a TP line must land on a real
  // sub-brand SKU, never the shell.
  const real = (i) => !Number(i.is_parent_brand);
  if (scm_item_code) {
    const r = items.find((i) => real(i) && i.scm_item_code === scm_item_code);
    if (r) return pick(r, 'scm_item_code');
  }
  if (item_name) {
    const r = items.find((i) => real(i) && norm(i.name) === norm(item_name));
    if (r) return pick(r, 'name');
  }
  return null;
}

// Every inventory row sharing the normalized item name — used to detect
// ambiguity (same name, different sizes) instead of silently first-matching.
// Shells are never candidates — they can't receive stock.
function itemNameCandidates(items, item_name) {
  if (!item_name) return [];
  return items
    .filter((i) => !Number(i.is_parent_brand) && norm(i.name) === norm(item_name))
    .map((i) => ({ id: i.id, name: i.name, bottle_size_ml: i.bottle_size_ml }));
}

// ---------- line classification ----------
// Precedence: missing_data > ambiguous > size_mismatch > matched > new.
// An scm_item_code match is authoritative — never ambiguous.
// Every status carries a human-readable reason (audit §4.2).
function classifyLine(line, match, candidates) {
  const qty = Number(line.quantity);
  if (!String(line.item_name || '').trim() || !Number.isFinite(qty) || qty <= 0) {
    return { status: 'missing_data', reason: 'Item name or quantity is missing' };
  }
  if (match && match.by === 'name' && candidates.length > 1) {
    return { status: 'ambiguous', reason: `${candidates.length} inventory items share this name — pick one` };
  }
  if (
    match && line.bottle_size_ml && match.bottle_size_ml &&
    Number(line.bottle_size_ml) !== Number(match.bottle_size_ml)
  ) {
    return {
      status: 'size_mismatch',
      reason: `Matched by ${match.by === 'scm_item_code' ? 'SCM code' : 'name'} but size differs (file ${line.bottle_size_ml}ml vs item ${match.bottle_size_ml}ml)`,
    };
  }
  if (match) {
    const sizeNote = line.bottle_size_ml && match.bottle_size_ml ? ' + size' : '';
    return { status: 'matched', reason: `Matched by ${match.by === 'scm_item_code' ? 'SCM code' : 'name'}${sizeNote}` };
  }
  return { status: 'new', reason: 'No existing item — will create new' };
}

// ---------- duplicate detection ----------
// Keys on tp_number + tp_date + supplier-identity (id OR normalized name OR
// scm code) — a respelled/new supplier cannot silently defeat it (audit §27).
// No-TP rows fall back to the supplier + date + total fingerprint.
function findDuplicatePurchase(existingPurchases, { tpNo, tpDate, partyName, scmPartyCode, supplierId, total }) {
  const tp = String(tpNo || '').trim();
  if (tp) {
    return existingPurchases.find((p) =>
      String(p.tp_number || '').trim() === tp &&
      String(p.tp_date || '') === String(tpDate || '') &&
      (
        (supplierId != null && p.supplier_id === supplierId) ||
        (partyName && norm(p.supplier_name) === norm(partyName)) ||
        (scmPartyCode && p.supplier_scm === scmPartyCode)
      )
    ) || null;
  }
  return existingPurchases.find((p) =>
    p.supplier_id === supplierId &&
    String(p.tp_date || '') === String(tpDate || '') &&
    Number(p.total_amount) === Number(total) &&
    String(p.notes || '').startsWith('TP import')
  ) || null;
}

// ---------- similar-TP warning ----------
// Partial TP entry is allowed — operators often type only the trailing digits
// of the long Auto TP No. Exact-match dedupe can't catch "4521" vs
// "TP/2026/4521", so we also compare digit sequences: when one TP's digits
// are a suffix of the other's (min 4 digits) for the same supplier, flag a
// soft warning. Never a hard block.
const tpDigits = (v) => String(v || '').replace(/\D/g, '');

function tpDigitsSimilar(a, b) {
  const da = tpDigits(a);
  const db = tpDigits(b);
  if (da.length < 4 || db.length < 4) return false;
  if (da === db) return false; // exact match is handled by hard dedupe
  return da.endsWith(db) || db.endsWith(da);
}

function findSimilarTp(existingPurchases, { tpNo, partyName, scmPartyCode, supplierId }) {
  const tp = String(tpNo || '').trim();
  if (!tp) return null;
  return existingPurchases.find((p) =>
    tpDigitsSimilar(tp, p.tp_number) &&
    (
      (supplierId != null && p.supplier_id === supplierId) ||
      (partyName && norm(p.supplier_name) === norm(partyName)) ||
      (scmPartyCode && p.supplier_scm === scmPartyCode)
    )
  ) || null;
}

// ---------- enrichment ----------
const PENDING_STATUSES = new Set(['missing_data', 'ambiguous', 'size_mismatch']);

function lineValue(l) {
  return (Number(l.quantity) || 0) * (Number(l.rate) || Number(l.mrp) || 0);
}

function enrichTpPreview({ purchases, suppliers, items, existingPurchases }) {
  const enriched = (purchases || []).map((p) => {
    const supplierMatch = matchSupplier(suppliers, p);
    const estValue = (p.lines || []).reduce((s, l) => s + lineValue(l), 0);
    const estBottles = (p.lines || []).reduce((s, l) => s + (Number(l.quantity) || 0), 0);
    const duplicate = findDuplicatePurchase(existingPurchases || [], {
      tpNo: p.auto_tp_no,
      tpDate: p.tp_date,
      partyName: p.party_name,
      scmPartyCode: p.scm_party_code,
      supplierId: supplierMatch ? supplierMatch.id : null,
      total: estValue,
    });
    // Soft warning — TP digits suffix-match an existing purchase for the same
    // supplier but not exactly (partial entry). Never blocks the import.
    const similarTp = duplicate ? null : findSimilarTp(existingPurchases || [], {
      tpNo: p.auto_tp_no,
      partyName: p.party_name,
      scmPartyCode: p.scm_party_code,
      supplierId: supplierMatch ? supplierMatch.id : null,
    });
    const lines = (p.lines || []).map((l) => {
      const match = matchItem(items, l);
      const candidates = itemNameCandidates(items, l.item_name);
      const cls = classifyLine(l, match, candidates);
      // TP carries an SCM code the matched item doesn't have yet — commit
      // will backfill it onto the item (never overwrites an existing code).
      const capture_scm = !!(match && !match.scm_item_code && l.scm_item_code);
      // Matched item isn't liquor-flagged — commit will flag it so the
      // stock lands in the excise register instead of slipping through.
      const flag_liquor = !!(match && !match.is_liquor);
      const parts = [cls.reason];
      if (capture_scm) parts.push('SCM code will be saved');
      if (flag_liquor) parts.push('will be marked as liquor');
      const reason = parts.join(' · ');
      return { ...l, match, candidates, status: cls.status, reason, capture_scm, flag_liquor };
    });
    return {
      ...p,
      supplier_match: supplierMatch,
      // Same backfill for the supplier's SCM party code.
      capture_party_scm: !!(supplierMatch && !supplierMatch.scm_party_code && p.scm_party_code),
      duplicate: duplicate
        ? { purchase_id: duplicate.id, status: duplicate.status, supplier_name: duplicate.supplier_name }
        : null,
      similar_tp: similarTp
        ? { purchase_id: similarTp.id, tp_number: similarTp.tp_number, status: similarTp.status, supplier_name: similarTp.supplier_name }
        : null,
      lines,
      est_value: estValue,
      est_bottles: estBottles,
      unmatched_lines: lines.filter((l) => !l.match).length,
      pending_lines: lines.filter((l) => PENDING_STATUSES.has(l.status)).length,
    };
  });

  const allLines = enriched.flatMap((p) => p.lines);
  const count = (st) => allLines.filter((l) => l.status === st).length;
  return {
    purchases: enriched,
    total_purchases: enriched.length,
    total_lines: allLines.length,
    matched_lines: count('matched'),
    new_lines: count('new'),
    pending_lines: allLines.filter((l) => PENDING_STATUSES.has(l.status)).length,
    size_mismatch_lines: count('size_mismatch'),
    ambiguous_lines: count('ambiguous'),
    missing_data_lines: count('missing_data'),
    unmatched_lines: allLines.filter((l) => !l.match).length,
    unmatched_suppliers: enriched.filter((p) => !p.supplier_match).length,
    duplicate_purchases: enriched.filter((p) => p.duplicate).length,
    est_bottles: enriched.reduce((s, p) => s + p.est_bottles, 0),
    est_value: enriched.reduce((s, p) => s + p.est_value, 0),
  };
}

module.exports = {
  norm,
  matchSupplier,
  matchItem,
  itemNameCandidates,
  classifyLine,
  findDuplicatePurchase,
  tpDigitsSimilar,
  findSimilarTp,
  enrichTpPreview,
  PENDING_STATUSES,
};
