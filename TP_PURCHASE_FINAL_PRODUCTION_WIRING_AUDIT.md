# TP + Purchase — Final Production Wiring & Acceptance Audit

**Date:** 2026-09-19 · **Type:** Read-only forensic audit · **Verdict: RED**

---

## Executive Summary

End-to-end wiring is real and mostly correct: preview is genuinely read-only, commit is atomic, confirmation writes `store_stock` + IN movements only, reversal is preserved, `current_stock` is never touched, and all filters/typeahead/badges are functional.

**One P1 stock-integrity defect found:** the operator's "Create new" decision on a `size_mismatch`/`ambiguous`/`missing_data` line is silently overridden by the stale preview `match` inside `commitTpPurchases` — the line links to the existing (wrong) item, no new item is created, and confirmation adds stock to the wrong item while the UI previewed "0 → qty (new)". This is exactly the §33 "UI says one thing, backend does another" failure mode.

## Scope

Phase A (TP import reconciliation) + Phase B (purchase UX) as claimed in `TP_PURCHASE_IMPLEMENTATION_FINAL_AUDIT.md`, verified independently against the repository.

## Documents Reviewed

`TP_PURCHASE_STOCK_END_TO_END_AUDIT.md`, `TP_PURCHASE_IMPLEMENTATION_FINAL_AUDIT.md` — claims verified, not assumed.

## Architecture Trace

| Operation | UI | Preload | IPC | Main/Service | DB | Refresh | Status |
|---|---|---|---|---|---|---|---|
| Import TP (pick+preview) | `Purchases.jsx` `handleImportTP` | `importData.pickFile/previewTP` | `import:pickFile`, `import:previewTP` | `tpParser` → `enrichTpPreview` | SELECT only | `setTpPreview` | PASS |
| TP commit | `handleCommitTP` | `importData.commitTP` | `import:commitTP` | `commitTpPurchases` (BEGIN…COMMIT) | suppliers, inventory_items, purchases, purchase_items | `load()` | **PARTIAL — P1** |
| New purchase (draft/confirm) | `handleSave` | `purchases.create` | `purchases:create` | `PurchaseService.confirmPurchase` (nested tx) | purchases, purchase_items, store_stock, stock_movements | `load()` | PASS |
| Confirm draft | `openConfirmPurchase`/`confirmPurchase`/`confirmWithTp` | `purchases.updateStatus`, `purchases.updateTp` | `purchases:updateStatus`, `purchases:updateTp` | `PurchaseService.confirmPurchase` → `StockService.addToStore` | store_stock + IN movement | `load()` | PASS |
| Cancel confirmed | — | `purchases.updateStatus` | `purchases:updateStatus('cancelled')` | `cancelConfirmedPurchase` → `ReversalService` | reversal movements | — | **FAIL — no UI** |
| Delete draft | — | `purchases.delete` | `purchases:delete` | `PurchaseService.deletePurchase` | purchases, purchase_items | — | **FAIL — no UI** |
| Last rates | `PurchaseStockEntry` | `purchases.lastRates` | `purchases:lastRates` | SELECT only | none | `load()` | PASS |
| Add supplier | `handleAddSupplier` | `purchases.addSupplier` | `purchases:addSupplier` | INSERT | suppliers | `load()` | PASS |

## TP Import Wiring

`Import TP` → `import:pickFile` (dialog, tp filters) → `import:previewTP` (`parseTpFile` → `groupIntoPurchases` → `enrichTpPreview`) → modal → `import:commitTP` → `commitTpPurchases` → drafts → confirm → `store_stock`. Fully wired; `Import.jsx` handles only raw-materials/recipes — no duplicate TP path.

## TP Reconciliation Verification

- **States:** `matched`/`new`/`size_mismatch`/`ambiguous`/`missing_data` all produced by `classifyLine` with reasons; `skipped` is UI-side; `duplicate` is purchase-level. All render as pills.
- **Matching order:** scm_item_code exact → normalized name exact. No fuzzy. `matchItem` uses `find` (first row) — for name matches with multiple rows, `classifyLine` correctly flags `ambiguous` (candidates > 1), so no silent first-match.
- **Edge cases:** same-name/different-size → ambiguous; scm+different-size → size_mismatch; missing name or qty ≤ 0 → missing_data. All verified in tests A–F.
- **Unresolved blocking:** `tpUnresolved` counts lines with `tpLineResolution() === null`; commit button disabled + early return. Verified.

## Operator Resolution → Payload

| Action | UI state | Payload | Backend result | Verdict |
|---|---|---|---|---|
| Match existing | `_match` | `inventory_item_id: _match.id` | links item | PASS |
| Accept (Use match) | `_decision:'accept'` | `inventory_item_id: match.id` | links preview match | PASS |
| Create (status `new`) | auto | `create_new: true` | INSERT item | PASS |
| **Create (size_mismatch/ambiguous/missing_data)** | `_decision:'create', _match:null` | `create_new: true`, `inventory_item_id: null`, **but `match` still present** | **links `match.id` — create ignored** | **P1** |
| Skip | `_skip` | `skip: true` | line excluded | PASS |
| Undo/Restore | clears flags | re-derives | correct | PASS |
| Change supplier | `_supplier` | `supplier_id` | used | PASS |

## Duplicate Protection

`findDuplicatePurchase`: TP'd rows need tp_number + tp_date + supplier identity (id OR normalized name OR scm code) — respelled suppliers still caught (test J2). TP-less rows fall back to `supplier_id + tp_date + total + notes LIKE 'TP import%'`. Preview flags `p.duplicate` (red card, no actions); commit re-checks and skips. In-file repeats caught via `existingPurchases.push`. **INFO:** fingerprint false-positives possible when both supplier_ids are NULL.

## Supplier Resolution

scm_party_code → normalized name → manual pick → `create_supplier` at commit only. `createdSuppliers` map prevents double-insert within one commit. Unresolved supplier → `supplier_id NULL` (column nullable) — allowed, documented.

## Commit Atomicity

`commitTpPurchases`: single `BEGIN`/`COMMIT`, `ROLLBACK` + rethrow on error; `import:commitTP` calls `saveDb()` only after success. No stock writes inside. Verified by tests M/K.

## Purchase Workflow Wiring

`purchases:create` wraps insert+items+optional confirm in `BEGIN`/`db._inTx` — `PurchaseService._inTransaction` sees `_inTx` and nests correctly (no premature COMMIT). `updateStatus('confirmed')` → `confirmPurchase` (own tx). `confirmWithTp` = `updateTp` + `updateStatus` — two IPC calls, not atomic (TP saved even if confirm fails; recoverable — INFO).

## Stock Integrity

`confirmPurchase` → `addToStore` per inventory-linked line: `store_stock += qty` + `movement_type='in'`, `reference_type='purchase'`, `purchase_item_id` set. `counter_stock`/`current_stock` untouched. Cancel → `cancelConfirmedPurchase` pre-validates all movements (already-reversed + sufficient store stock) then `reverseMovement` per IN → `consumeFromStore` + reversal flags. Verified tests N/O/P/Q.

## current_stock Boundary Check

No new TP/purchase code reads or writes `current_stock`. `StockService` never updates it (pre-existing architectural debt, out of scope). PASS.

## Purchase Filters

`filteredPurchases` memo: search (invoice/tp/supplier), status chips, supplier dropdown, `invoice_date` string-compare range, Clear button. All functional; empty state shows full table only when `purchases.length===0` (filtered-empty shows empty table — acceptable). String date compare works for ISO `YYYY-MM-DD`; non-ISO legacy `invoice_date` values could misorder (INFO).

## Item Typeahead

Filters `categoryItems` (already type+category scoped) by `name + scm_item_code + barcode + bottle_size_ml`, cap 30. Selection sets id/name/unit/rate. Issues: **Enter inside the search input triggers `onAdd()`** (section-level `handleKeyDown`) instead of picking a result; no Escape/arrow-key navigation (P3). Same-name different-size items both listed with size suffix — correct.

## Last Purchase Rate

`purchases:lastRates` — SELECT only, first row per item ordered by `invoice_date DESC, id DESC, pi.id DESC`, excludes `cancelled`. **Includes drafts** — "last rate" may come from an unconfirmed draft (INFO). Display-only; never written back.

## Source Detection

`purchaseSource`: `excise_exempt` → DIRECT; `notes` starts with `TP import` → TP badge; else MANUAL. **Heuristic, not authoritative** — historical purchases without markers show MANUAL; a manual purchase with notes typed as "TP import …" would mislabel (INFO).

## Error Handling

Mutations toast on `{success:false}` and reset loading flags in `finally`. **P3:** `load()` `Promise.all` has no `.catch` — a rejected IPC leaves `loading=true` forever. `handleImportTP` silently returns on non-cancel pick failure.

## UI Refresh / State Consistency

`load()` re-fetches purchases+suppliers+inventory+lastRates after save/confirm/commit/supplier-add. View modal re-fetches via `getById`. No stale-state defects found.

## RBAC

Route `/purchases` guarded to `['owner','manager']` (`App.jsx:368`). **No IPC-level role checks** in `purchases.js`/`import.js` — `purchases:updateStatus` accepts and ignores `userId`. App-wide pattern (no handler enforces roles); flagged INFO, not a new exposure.

## IPC Security

Renderer reaches DB only via `contextBridge` `window.api`. `purchases:lastRates` is SELECT-only. No new attack surface beyond one read channel.

## Production DB Compatibility

`resources/seed/samindra.db` verified: all required columns present (`scm_item_code`, `scm_party_code`, TP/transporter block, `purchase_items` TP cols, `stock_movements` reversal cols). `excise_exempt` absent in seed — added by `phase8_excise_exempt_migrations` at startup; all uses column-guarded (`hasExciseExemptCol`). Old purchases read fine; source badge degrades to MANUAL gracefully.

## Schema/Migration Verification

**Zero production schema changes from this work.** `git diff database/` shows only the phase8 excise-exempt registration (prior session). Test-file ALTERs are test-env only.

## Test Verification

`tests/tp-reconciliation.test.js` — 25 tests genuinely assert: zero preview mutation (L), counter/current untouched (N/O/P/X), atomic commit (M), reversal (Q), dedupe (J/J2/K/R), no silent overwrite (S), size-aware matching (A–C). **Gap:** no test covers "Create new on a matched line" — the P1 path.

- Focused: **25/25 pass**
- Full suite: **374 pass / 15 fail** — all baseline, in unmodified paths (invariants×6 env-dependent, migration×3, backup×1, phase3×3/phase4×1/phase6×1 consumption-throw expectations)
- New failures: **none**

## Build Verification

`npx vite build` — clean, 2676 modules, no errors. Electron-builder not run (unchanged packaging config).

## Manual QA

**NOT EXECUTED** — no GUI automation available in this environment. The 35-step checklist in `TP_PURCHASE_IMPLEMENTATION_FINAL_AUDIT.md` §6 remains for operator run-through. Note: TEST 34–35 (cancel/reversal) cannot be executed — no cancel UI exists.

## Defects

### P1 — "Create new" on a matched line silently links the existing item
- **Location:** `electron/utils/tpCommit.js:114` (`let itemId = l.inventory_item_id || l.match?.id || null`) + `src/screens/Purchases.jsx:119-127` (payload spreads `...l`, keeping `match`).
- **Repro:** import TP → line classifies `size_mismatch`/`ambiguous`/`missing_data` with a match → click **Create new** → commit → draft's `purchase_items.inventory_item_id` = the matched item, not a new item.
- **Observed:** no `inventory_items` INSERT; line linked to existing item; confirm adds stock to wrong item. UI preview showed "0 → qty (new)".
- **Expected:** `create_new` wins — new item inserted, line linked to it.
- **Affected data:** `purchase_items.inventory_item_id`, `inventory_items` (missing row), `store_stock` on confirm (wrong item).
- **Evidence:** `tpLineResolution` → `res2==='create'` sets `inventory_item_id:null`, `create_new:true`; `tpCommit` evaluates `l.match?.id` before `l.create_new`.
- **Next action:** in `tpCommit`, honor `create_new` first (`let itemId = l.create_new ? null : (l.inventory_item_id || l.match?.id || null)`), or strip `match` in the payload for create resolutions. Add a regression test.

### P2 — Unconfirmable, undeletable stuck drafts
- **Location:** `Purchases.jsx` (no delete/cancel UI) + `PurchaseService._validateItemQuantity`.
- **Repro:** `missing_data` line with qty 0 → Match or Create → commit → draft with `quantity=0` → Confirm → `invalidQuantity` throw. Draft cannot be confirmed, cancelled, or deleted from the UI.
- **Expected:** either block non-skip resolution of qty≤0 lines, or expose draft delete.
- **Next action:** restrict Match/Create on qty≤0 lines to Skip-only, or surface `purchases:delete` for drafts.

### P2 — No cancel/delete purchase UI
- Backend `purchases:updateStatus('cancelled')` and `purchases:delete` are fully wired to services but unreachable from any screen. Reversal path exists but cannot be triggered by an operator.

### P3 — `load()` unhandled rejection
- `Purchases.jsx:143-149` — `Promise.all` without `.catch`; a failed IPC leaves the spinner stuck and stale data.

### P3 — Typeahead keyboard behavior
- Enter in the item search input fires `onAdd()` (section `handleKeyDown`), not result selection; no Escape/arrows.

## Known Limitations

- TP-less duplicate fingerprint (`supplier_id+tp_date+total+notes`) can false-positive when both supplier_ids are NULL.
- `lastRates` includes draft purchases.
- Source badges are heuristic; pre-implementation purchases show MANUAL.
- TP file carries no purchase rate — commit uses MRP as rate (documented, pre-existing).
- No IPC-level RBAC anywhere in the app (existing posture).

## Recommended Next Actions

1. **Fix P1** — make `create_new` authoritative in `commitTpPurchases`; add regression test for create-on-matched-line.
2. **Fix P2** — gate qty≤0 lines to Skip-only, or add draft-delete UI; consider exposing cancel for confirmed purchases.
3. Add `.catch` to `load()`; scope Enter-to-add to non-search inputs; add Escape to typeahead.
4. Re-run the 35-step manual QA after fixes.

## Final Verdict

**RED** — one P1 stock-integrity defect: operator "Create new" is silently overridden by the stale preview match, producing wrong-item stock linkage on confirm. Everything else traced clean, but per the verdict rule a stock-integrity defect blocks GREEN/YELLOW until fixed.
