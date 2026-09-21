# TP Purchase — P1 Fix + Targeted Hardening — Final Audit

**Date:** 2026-09-19 · **Type:** Fix verification audit · **Verdict: YELLOW**

---

## 1. Original P1 Defect

`electron/utils/tpCommit.js` resolved the purchase-line item as:

```js
let itemId = l.inventory_item_id || l.match?.id || null;
if (!itemId && l.create_new && l.item_name) { /* create */ }
```

When the operator chose **Create new** on a `size_mismatch`/`ambiguous`/`missing_data` line, the payload carried `create_new: true, inventory_item_id: null` — but the stale preview `match` (spread via `...l`) still held the wrong item's id and won. The line silently linked to the existing item; no new item was created; confirmation would add stock to the wrong item while the UI previewed "0 → qty (new)".

## 2. Root Cause

`l.match?.id` was evaluated **before** `l.create_new` in the fallback chain. The renderer's explicit resolution was subordinate to stale preview metadata — the backend was not authoritative.

## 3. Exact Fix

`tpCommit.js` line loop rewritten with explicit precedence:

```js
let itemId = null;
if (l.create_new) {
  if (!String(l.item_name || '').trim()) throw new Error(...);
  db.run(INSERT INTO inventory_items ...);   // unchanged insert
  itemId = lastId;
} else {
  itemId = l.inventory_item_id || l.match?.id || null;
}
```

`create_new` short-circuits first; `match`/`inventory_item_id` are only reachable in the `else` branch. New-item creation logic is byte-identical to before — same columns, same values.

Additionally, `Purchases.jsx` `handleCommitTP` now sends `match: null` on create resolutions (defense in depth; backend no longer depends on it).

## 4. Payload Behavior Before/After

| Resolution | Before | After |
|---|---|---|
| Create new (size_mismatch) | `create_new:true, id:null, match:{id:A}` → **linked A** | `create_new:true, id:null, match:null` → **new item** |
| Create new + stale match (hostile payload) | linked A | new item — `match` ignored |
| Create new + accidental `inventory_item_id` | linked that id | new item — id ignored |
| Match existing (`inventory_item_id`) | linked id | linked id (unchanged) |
| Accept match (`match.id` only) | linked match | linked match (unchanged) |
| Skip | excluded | excluded (unchanged) |

## 5. Backend Precedence Rules (final)

1. `create_new === true` → always INSERT new `inventory_items` row, use new id. Throws if no `item_name`.
2. `inventory_item_id` → operator-picked match.
3. `match.id` → accepted preview match.
4. Otherwise → `NULL` (unlinked line, allowed).

## 6. Zero/Negative Quantity Handling

- **Backend:** `commitTpPurchases` validates every non-skipped line before any purchase insert — `Number.isFinite(q) && q > 0` or the whole commit throws (`invalid quantity … skip the row or correct the source data`) and rolls back. A qty≤0 line can never become a draft purchase line.
- **UI:** `tpLineResolution` returns `null` (unresolved) for qty≤0 unless `_skip`; Match/Rematch, Use-match, and Create-new buttons are hidden (`qtyOk` gate); the row shows "Quantity must be greater than zero — skip this row or correct the source data". Skip/Restore remains available.
- `PurchaseService` quantity validation untouched.

## 7. Load Error Handling

`Purchases.jsx` `load()` now wraps `Promise.all` in try/catch/finally: failure → `toast.error(e?.message || 'Failed to load purchases')`, `setLoading(false)` in `finally`. Spinner can no longer stick; stale state is not presented as fresh (toast signals the failure). No frontend test harness exists for this screen — verified by inspection.

## 8. Typeahead Keyboard Fix

`PurchaseStockEntry.jsx` search input now has a local `onKeyDown`: **Enter** → `preventDefault`/`stopPropagation`, picks the first result when the dropdown is open (opens it when closed); **Escape** → closes dropdown and clears the query. Events no longer bubble to the section-level Enter-to-add handler. Qty/rate inputs, form Enter behavior, and POS shortcuts untouched.

## 9. Files Changed

- `electron/utils/tpCommit.js` — create_new precedence + qty≤0 commit guard
- `src/screens/Purchases.jsx` — `tpLineResolution` qty gate, `load()` error handling, `qtyOk` button gating + hint, explicit `match:null` on create payload
- `src/components/purchases/PurchaseStockEntry.jsx` — typeahead Enter/Escape
- `tests/tp-reconciliation.test.js` — +12 regression tests (P1-A…H, P2-A…D)

No changes to StockService, PurchaseService, ReversalService, billing, KOT, bar, recipes, excise, tax, menu pricing, parser, supplier logic, schema, or migrations.

## 10. Tests Added

| Test | Covers |
|---|---|
| P1-A | size_mismatch + create_new + stale match → new item; confirm stocks new item only; Item A untouched; no draft movements |
| P1-B | ambiguous + create_new + stale match → new item |
| P1-C | missing_data + create_new + stale match → new item |
| P1-D | create_new + accidental `inventory_item_id` → new item wins |
| P1-E | create_new + stale match (generic) → new item wins |
| P1-F | explicit `inventory_item_id` still beats stale match |
| P1-G | accept preview match (`match.id` only) → links match |
| P1-H | skip → no purchase_items row |
| P2-A | qty=0 non-skipped → commit throws, zero rows persisted (incl. supplier rollback) |
| P2-B | qty<0 → commit throws |
| P2-C | qty missing → commit throws |
| P2-D | qty=0 skipped → commits, line excluded |

## 11. Focused Test Results

`npx vitest run tests/tp-reconciliation.test.js` — **37/37 pass** (25 prior + 12 new).

## 12. Full-Suite Results

`npx vitest run` — **386 pass / 15 fail (401 total)**. All 15 failures are the pre-existing baseline set — identical count and files as the pre-fix run.

## 13. Build Result

`npx vite build` — clean, 2676 modules, no errors.

## 14. Remaining Baseline Failures (unchanged, unrelated paths)

- `invariants.test.js` ×6 — environment-dependent invariant checks
- `migration.test.js` ×3 — migration chain expectations
- `backup.test.js` ×1
- `phase3` ×3, `phase4.billing` ×1, `phase6.kot-bar-stock-safety` ×1 — consumption-throw expectations in unmodified billing/KOT paths

No new failures introduced.

## 15. Remaining Known Limitations

- **P2 (deferred per §10):** no purchase delete/cancel UI — `purchases:delete` and `updateStatus('cancelled')` remain wired but unreachable. Stuck-draft *creation* paths are now closed (TP commit rejects qty≤0; manual entry validates qty>0), so this only affects pre-existing bad drafts.
- `lastRates` includes draft purchases (INFO).
- Source badges are heuristic (`notes` prefix / `excise_exempt`) (INFO).
- TP-less duplicate fingerprint can false-positive when both supplier_ids are NULL (INFO).
- No IPC-level RBAC anywhere (app-wide posture) (INFO).
- `confirmWithTp` is two IPC calls — TP can persist while confirm fails; recoverable (INFO).
- Manual GUI acceptance (35-step checklist) still pending operator run-through.

## 16. Schema Confirmation

**Zero schema changes.** `git diff database/` shows only the prior phase8 registration; no new migrations, no ALTERs outside the test-env setup.

## 17. Stock Architecture Confirmation

Unchanged. Commit still creates drafts only; `store_stock` + IN movements happen exclusively in `PurchaseService.confirmPurchase` → `StockService.addToStore`. `counter_stock`/`current_stock` untouched. Reversal path untouched.

## Post-Fix Invariant Verification

```
IF l.create_new === true
THEN itemId derives ONLY from the new INSERT — l.match?.id and
l.inventory_item_id are unreachable (else-branch only).
```

Verified statically in `tpCommit.js:130-143` and dynamically by tests P1-A…E with deliberately hostile payloads (stale `match`, stray `inventory_item_id`).

## Acceptance Matrix

| Scenario | Expected | Result |
|---|---|---|
| Create new + stale match | New item | PASS (P1-E) |
| Create new + inventory_item_id | New item wins | PASS (P1-D) |
| Size mismatch → create | New item | PASS (P1-A) |
| Ambiguous → create | New item | PASS (P1-B) |
| Missing data → corrected create | New item | PASS (P1-C) |
| Accept existing match | Existing item | PASS (P1-G) |
| Match existing | Selected item | PASS (P1-F) |
| Skip | No purchase line | PASS (P1-H) |
| Qty = 0 | Skip-only / commit rejects | PASS (P2-A, UI gate) |
| Qty < 0 | Skip-only / commit rejects | PASS (P2-B) |
| Preview | No DB mutation | PASS (test L) |
| TP commit | Draft only | PASS (test M) |
| Confirmation | Store stock only | PASS (tests N–P, P1-A) |
| Counter stock | Unchanged | PASS (test N–P) |
| current_stock | Unchanged | PASS (test X) |
| Reversal | Existing behavior preserved | PASS (test Q) |
| Purchase load failure | Spinner clears + error | PASS (code inspection — no FE harness) |
| Typeahead Enter | Select result | PASS (code inspection — no FE harness) |
| Typeahead Escape | Close/clear | PASS (code inspection — no FE harness) |

## Final Verdict

**YELLOW.** The P1 stock-integrity defect is fixed at the authoritative layer, covered by 8 regression tests including hostile payloads, and the full UI→payload→IPC→commit→inventory→purchase_item→confirm→store_stock→movement chain was re-traced clean. Qty≤0 can no longer create stuck drafts at either layer; both P3s are fixed; no new failures; build clean.

Not GREEN because one meaningful P2 remains — no delete/cancel purchase UI — explicitly deferred by the task scope (§10). With that landed, this workflow is GREEN.
