# IMPLEMENTATION DECISIONS — Client Upgrade

Date: 2026-09-17. Branch: `client-upgrade`. Scope: safe, evidenced gaps only — no invented semantics, no duplication of existing foundations.

## 1. Excise STEP 9 backend restore (defect fix)

**Problem.** `electron/ipc/excise.js` had been reverted to a pre-STEP-9 state (an earlier `git restore` during a file-rescue). Consequences found in audit:

- `getDailyRegisterData` sales-by-size joined `stock_movements.reference_type='bar_order'` — a movement path removed in Phase 6 → **sales breakdown always empty**.
- `sold_today` summed ALL `out` movements (adjustments, breakage, reversal-outs) — not just sales.
- `purchased_today` summed ALL `in` movements including reversal restores.
- Preload (`preload.js:163-172`) and `ExciseRegister.jsx` call `excise:getChatai`, `excise:getFLR4`, `excise:exportChataiPDF`, `excise:exportFLR4PDF` — **none were registered** → renderer "no handler" errors on the FL-3 Chatai and FLR-4 tabs.

**Decisions.**

- **Sales source = `bill_items ⋈ bills`**, filtered `COALESCE(b.is_voided,0)=0`, grouped by `bill_items.peg_size_ml` (snapshotted at billing — immune to later menu edits). Voided bills excluded; unpaid-khata bills count as sales because stock physically left the counter (khata is a credit sale, not a void).
- **`sold_today`** = `movement_type='out' AND reference_type='bill' AND COALESCE(is_reversal,0)=0`. Adjustments/breakage are not sales; reversed (cancelled-bill) consumption excluded.
- **`purchased_today`** = `movement_type='in' AND reference_type='purchase'`. Reversal `in` restores (`reference_type='reversal'`) excluded.
- **Opening/closing math unchanged** — still derived from `current_stock` + all-movement deltas after the date (reversal pairs net to zero, so the identity holds).
- **`bulk_liters`** per register row = `Σ(quantity × peg_size_ml)/1000` from the same bill_items source; surfaced as a "Bulk Ltr" column in the FL-3A PDF after the Sales size group, with section + grand totals.
- **FL-3 Chatai** (`getChataiData`): date-wise bulk liters of `is_liquor=1` sales; peg lines contribute `qty × peg_size_ml`, full-bottle lines `qty × bottle_size_ml`. Returns `{rows:[{date,bulk_liters}], total_bulk_liters}` — the exact shape `ExciseRegister.jsx` consumes.
- **FLR-4** (`getFLR4Data`): monthly bulk-liters matrix — columns are `excise_class × origin` combos present on liquor items (migration-20 columns), rows are Opening / Receipts / Sales / Breakage-Uttage / Closing. Breakage sourced from `stock_movements.reason IN ('breakage','uttage')`. Permit row intentionally absent — permit tracking has no data source yet (CLIENT INPUT).
- **Header**: `getExciseMeta` now reads `excise_address` (falls back to `restaurant_address`); FL-3A PDF prints address + "REPORT Of {date}".
- **4 handlers registered**: `excise:getChatai`, `excise:getFLR4`, `excise:exportChataiPDF`, `excise:exportFLR4PDF` — matching preload/UI contract. PDFs reuse `exportPdfFromHtml`.

## 2. `excise_address` setting

Added `['excise_address','']` to settings defaults (`db.js`) and an "Excise Address (for FL-3A header)" input in `Settings.jsx` licence section (included in `saveSection` keys).

## 3. Editable line rate

- `orders:updateItem` now accepts optional `unit_price` (validated finite ≥ 0); existing callers passing only quantity/notes are unaffected.
- `TablesPOS.jsx`: cart line unit price is tap-to-edit (inline input, Enter/blur commits, Escape cancels). Edited rate lives in `localCart` and persists via `orders:replaceItems` which already writes `unit_price`. Rate applies to the bill line only — menu master untouched (same contract as Quick Add).

## 4. Migration 22 — customers entity

- New `customers` table: `name`, `phone`, `address`, `permit_holder` (0/1), `permit_number`, `notes`. Index on `phone`.
- `orders.customer_id` nullable FK → `customers(id) ON DELETE SET NULL`. Existing `customer_name/phone/delivery_address` columns remain the operator-facing fields; `customer_id` is populated when a saved customer is picked (UI wiring deferred — additive only, zero behaviour change).
- Permit semantics (FLR-4 permit row, sale restrictions) deliberately NOT implemented — CLIENT INPUT required.

## 5. `schema.js` parity repairs

While adding migration-22 parity, found `schema.js` had drifted from migrated DBs — fixed:

- Added missing migration-21 columns: `inventory_items(case_size,mrp,abv_percent,scm_item_code)`, `suppliers(scm_party_code,district)`, `purchases(16 TP/inward/transporter cols)`.
- Added `stock_movements(is_reversal,related_movement_id,reversal_group_id)` (migration 17) and `bills.is_voided` (phase-7/8).
- Restored `orders.status` CHECK to `('open','held','billed','paid','cancelled')` — working tree had dropped `'paid'`, breaking the legacy-compat test.
- Removed a duplicated `case_size/mrp/abv_percent/scm_item_code` block (double-applied edit).

## 6. Deferred (documented, not implemented)

- **Tax profiles** (CGST/SGST split, per-category profiles): MEDIUM GAP — needs category-mapping UI design; flat `food_gst_percent`/`liquor_gst_percent` keep working.
- **TPDetails.xls import**: file not in repo — CLIENT INPUT; manual TP entry (STEP 10) covers the workflow.
- **Recipe/BOM deduction**: no recipe data/rules supplied — hook point is `StockConsumptionService.consumeForBillItem`.
- **Khata→customers link + customer picker UI**: table exists now; wiring deferred to keep this change additive.

## Tooling note

The `edit` tool intermittently produced phantom writes on `excise.js`/`schema.js` (reported success, disk unchanged — likely a file-watcher/IDE conflict). All such edits were re-applied via verified Node patch scripts (`scripts/_patch-*.js`, self-deleting) that read→patch→write→verify. `TablesPOS.jsx` also had a duplicated tail (same corruption pattern as the earlier `schema.js` incident) — removed.
