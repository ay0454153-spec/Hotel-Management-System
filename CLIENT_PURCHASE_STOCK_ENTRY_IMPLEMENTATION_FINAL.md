# CLIENT PURCHASE / STOCK ENTRY IMPLEMENTATION FINAL

**Date:** 2026-09-18
**Baseline:** `CLIENT_PURCHASE_STOCK_ENTRY_FORENSIC_AUDIT.md`
**Scope:** Controlled UI-layer redesign of the Purchase Entry experience. No backend, schema, IPC, service, or stock-logic changes.

---

## 1. Executive Summary

The New Purchase modal was rebuilt into the client's boxed **Stock Entry** workflow: boxed supplier/bill/inward/TP header → transporter (collapsible) → single-line Stock Entry composer (Type → Category → Item cascade) → committed multi-line grid → summary → Save Draft / Confirm & Update Stock.

**Backend untouched.** `purchases:create` receives the identical payload shape; `PurchaseService.confirmPurchase` remains the only stock-posting path. The one approved behavioral change is the **conditional TP gate**: TP is now required at confirm only when a committed line resolves to a liquor inventory item (`is_liquor=1`), matching the client's "TP only for liquor" workflow. Kitchen-only purchases confirm without TP.

## 2. UX Changes

| Area | Before | After |
|---|---|---|
| Header | Flat rows of inputs | Boxed "Purchase / Stock Entry" section; supplier + Bill No + Inward No on row 1, read-only supplier address echo, Bill/Inward/TP dates row, TP Number + Manual TP + Received Date row |
| Line entry | Editable multi-row grid, flat item select with optgroups | Dedicated Stock Entry box: **Type (Bar/Kitchen) → Category → Item** cascade, read-only Size, qty/unit/rate/tax, liquor metadata row, **ADD ITEM** button + Enter-to-add |
| Grid | Editable rows | Committed read-only table: #, Type chip (BAR/KITCHEN), Category, Item (+metadata sub-line), Size, Qty, Unit, Rate, Tax%, Total, TP, edit/remove |
| Summary | Footer total only | Summary box: Bill Amount + Tax (incl.) computed; Discount/TCS/Extra/Paid inputs; **no invented Balance** |
| TP gate | Required for ALL confirms | Required only when a line resolves to `is_liquor=1` |
| Enter key | Saved draft from any field | Adds the composed line inside Stock Entry only; never saves a partial purchase |
| New Purchase | Reopened with stale lines | Resets composer + form on open |

## 3. Files Changed

**New (presentational only):**
- `src/components/purchases/PurchaseHeader.jsx` — boxed header, supplier select + "+ New", address echo, all six TP/inward fields + bill fields
- `src/components/purchases/PurchaseStockEntry.jsx` — Type→Category→Item cascade, custom-item fallback, qty/unit/rate/tax, line TP/cases/batch/mfg/MRP, live line total, ADD ITEM, Enter-to-add
- `src/components/purchases/PurchaseItemsGrid.jsx` — committed lines table, type chips, metadata sub-line, edit/remove
- `src/components/purchases/PurchaseSummary.jsx` — Bill Amount, Tax (incl.), Discount/TCS/Extra/Paid inputs

**Modified:**
- `src/screens/Purchases.jsx` — state model (committed `lines` + `entry`/`entryType`/`entryCategory` composer), `addLine`/`editLine`/`removeLine`/`onTypeChange`/`onCategoryChange`, conditional TP gate in `handleSave` + `openConfirmPurchase`, `openNewPurchase` reset, modal body rewired to the four components, modal-level `onEnter` removed, `fillLineItems` missing-key toast replaced with literal

**Zero backend files touched.**

## 4. Existing Backend Paths Preserved

`Purchases.jsx → preload → electron/ipc/purchases.js → PurchaseService → StockService → stock_movements → inventory_items.store_stock` — unchanged. `purchases:create` still receives `{...form, supplier_id, items[], status, created_by}`; items carry exactly `inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount, tp_no, qty_cases, batch_no, mfg_month, mrp` (display-only keys `stock_type`/`category`/`size_label` are stripped before send). Line total formula unchanged: `qty × rate × (1 + tax%/100)`.

## 5. Supplier/Header Changes

Supplier `<select>` + "+ New" button preserved; supplier modal unchanged. Selected supplier's stored `address` is echoed read-only — no new field. Bill No = `invoice_number`, Inward No = `inward_no`, Bill Date = `invoice_date`, Inward Date = `inward_date`, TP Date = `tp_date`, TP Number = `tp_number`, Manual TP = `manual_tp_no`, Received Date = `received_date` — all existing columns, all still sent.

## 6. Kitchen/Bar Selection

Type selector (`Bar / Liquor` | `Kitchen / Food`) filters strictly on `inventory_items.is_liquor` — the existing authoritative flag. No new classification, no name inference. Default is Bar (client's primary TP workflow); switching type resets category + item.

## 7. Category/Item Selection

Category dropdown derives from `DISTINCT inventory_items.category` within the selected type (fallback `General`). Item dropdown lists only items of that type+category, showing `name · {bottle_size_ml}ml` for liquor. A "— Custom item (no stock link) —" option preserves the existing non-stock-line capability (`inventory_item_id = null`). Size shows `bottle_size_ml` for liquor, `—` otherwise.

## 8. Line Entry

Composer validates on ADD: item selected-or-typed, qty > 0, rate present ≥ 0. On commit, the line stores display metadata (`stock_type`, `category`, `size_label`) plus all existing persistence fields. Type+Category persist after add for fast repeat entry. Enter inside any entry input commits the line.

## 9. Purchase Grid

Read-only committed rows; hover reveals edit (loads line back into composer) and remove. Liquor metadata renders as a compact sub-line (`Cases · Batch · Mfg · MRP`) under the item name — grid stays narrow. Empty state prompts ADD ITEM / Enter.

## 10. TP / Inward Handling

All six fields preserved and labeled by existing meaning: `tp_number` (TP Number), `tp_date`, `manual_tp_no` (Manual TP No), `received_date`, `inward_no`, `inward_date`. Per-line `tp_no` in the composer + grid TP column. **Conditional gate implemented per spec §14:** confirm requires `tp_number` only when ≥1 committed line resolves to `is_liquor=1`; `openConfirmPurchase` (draft list) now fetches the full purchase and applies the same check before showing the TP modal — kitchen-only drafts confirm directly. No TP generation, no storage change, no excise change.

## 11. Summary Handling

Bill Amount = Σ line totals (matches backend `subtotal`/`total_amount`). Tax (incl.) = Σ `qty·rate·tax%/100` (matches backend `tax_amount`). Discount/TCS%/Extra/Paid remain editable stored fields — **no Balance shown**; no formula invented.

## 12. Stock Posting Preservation

`PurchaseService.confirmPurchase` → `StockService.addToStore` → `store_stock += qty` + IN movement — untouched. Confirm still runs inside the `purchases:create` transaction (atomic). No stock math in React; `qty_cases` still informational only; no unit conversion added.

## 13. Excise Preservation

`electron/ipc/excise.js` untouched. Purchases still write `tp_number`, `tp_date`, `invoice_number`, `supplier_id` identically, and confirm still creates `stock_movements(type='in', reference_type='purchase')` — the exact join the daily register reads.

## 14. TP Import Regression

`tpParser.js`, `import:previewTP`, `import:commitTP`, duplicate detection, SCM matching, auto item creation — **zero changes**. Imported drafts flow through the same confirm path; since TP-imported lines resolve to `is_liquor=1` items, the conditional gate still requires TP for them (they always carry `auto_tp_no` → `tp_number`, so behavior is identical).

## 15. Manual QA Results

**Verified programmatically:**
- `npx vite build` — clean (2663 modules, no errors)
- `npx vitest run` — `tests/phase5.purchase.test.js` **28/28 passed** (confirm/cancel/delete/state machine/atomicity)
- Component prop wiring, translation keys, lucide exports — verified

**Requires operator runtime QA** (Electron UI can't be driven headlessly — `window.api` needs the running app). Checklist for the operator:
- Kitchen purchase: Kitchen type → category → item → qty/rate → ADD → second line → Save Draft → Confirm (no TP prompt) → stock + IN movement
- Liquor purchase: Bar type → category → item (size shows) → TP required on confirm → Excise daily register shows receipt
- Mixed purchase: kitchen + liquor lines → TP required → confirm
- Multi-line (5+): totals, edit line back to composer, remove
- Draft confirm from list: liquor draft without TP → TP modal; kitchen draft → direct confirm
- Cancel confirmed purchase → reversal movements, stock restored
- TP Import smoke: pick file → preview → commit → drafts → confirm
- Restart app → history intact

## 16. Build Result

`npx vite build` — **PASS** (31.3s, no warnings beyond pre-existing package-type notice).

## 17. Test Result

`npx vitest run` — **281 passed / 15 failed**. All 15 failures are **pre-existing baseline**, unrelated to this pass:
- `phase3.commercial-domain` (3), `phase4.billing` (1), `phase6.kot-bar-stock-safety` (1) — expect "insufficient stock" throws; the prior `allowNegative` change intentionally removed them
- `invariants` (6) — V1 production-copy anomalies (counter_stock≥0, paid_at anomalies, etc.)
- `migration` (3), `backup` (1) — infra/metadata tests

No new regressions. Purchase suite fully green.

## 18. Known Limitations

- **Menu Sale Rate not implemented** — no `purchase_items.sale_rate`; sale price stays in Menu Items
- **Balance formula not invented** — Discount/TCS/Extra/Paid stored, not computed
- **Purchase invoice auto-numbering not implemented** — manual `invoice_number`
- **Inward auto-numbering not implemented** — manual `inward_no`
- **TP auto-generation not implemented** — TP stays manual/imported (correct — govt-issued)
- **`qty_cases` conversion unchanged** — stored, not multiplied into quantity
- **Kitchen unit conversion unchanged** — `purchase_unit→consumption_unit` not applied at posting
- **TP post-confirm hardening remains separate** — `purchases:updateTp` still has no status guard (see §20)
- **Draft edit not implemented** — drafts can be viewed/confirmed/deleted, not edited (would need a new IPC; out of scope)
- **`current_stock` legacy field** — `addToStore` updates `store_stock` only; store+counter remains authoritative

## 19. Client Decisions Still Required

From the forensic audit §20: (1) Balance formula, (2) confirm TP-conditional rule works as deployed, (3) auto-numbering scope for bill/inward, (4) Menu Sale Rate per line (schema add) vs Menu Items, (5) cases→bottles auto-compute, (6) kitchen unit conversion at posting, (7) lock TP after confirm.

## 20. Risk Register

| Risk | Level | Mitigation |
|---|---|---|
| Kitchen-only confirm no longer prompts TP — operator may expect it | Low | Matches client reference; TP modal still appears for liquor drafts |
| Custom (unlinked) lines bypass TP gate even if named like liquor | Low | Unlinked lines post no stock; gate resolves `is_liquor` on real items only |
| `updateTp` unguarded — TP editable post-confirm | **Med** | **Separate hardening item:** restrict `purchases:updateTp` to draft status (one-line guard in `electron/ipc/purchases.js`) — not done in this UI pass per spec §25 |
| Enter-to-add surprises users used to Enter=save | Low | Documented; Enter no longer saves partial purchases (safer) |
| Category list depends on existing `category` values | Low | Falls back to `General`; no categories invented |

## 21. Rollback Plan

All changes are confined to `src/screens/Purchases.jsx` + 4 new files under `src/components/purchases/`. Rollback = `git checkout src/screens/Purchases.jsx` and delete the new directory. No DB, schema, IPC, or service changes exist to revert. Data written by the new UI is identical in shape to the old UI — purchases created post-change remain valid after rollback.

## 22. Final GO / NO-GO

**GO** — pending operator runtime QA (§15 checklist). Build clean, purchase backend fully green, zero backend delta, all spec safety rules honored. The only behavioral change is the explicitly authorized conditional TP gate.
