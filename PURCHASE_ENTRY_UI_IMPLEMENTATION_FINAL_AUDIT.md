# Purchase Entry Workstation — Implementation Audit (FINAL)

**Date:** 2026-09-20 · **Type:** Frontend redesign · **Backend changes:** NONE
**Spec:** `Purchase_Entry_UI_Explanation_v2.pptx` · **Basis:** `PURCHASE_ENTRY_CLIENT_SPEC_GAP_AUDIT.md` (verified)

---

## 1. What was changed

The `/purchases` screen was redesigned from a **list + modal** into a **single-screen keyboard-first workstation**:

- Bill header (dealer typeahead, bill no/date, remark, TP, lock) — always on screen
- Dominant "Add Purchase Item" composer — total-price → unit-rate entry
- Client mini grid — `# | Product | Brand | Qty | Purchase | Menu | Total | TP | Stock | Excise`
- Derived summary strip + charges row
- Sticky bottom action bar — Calculate / Prev / Next / New Bill / Save Draft / SAVE·POST / Close
- Bills drawer — slide-over purchase history; clicking a bill loads it read-only into the workstation (view mode) with all lifecycle actions in the action bar

## 2. Files changed

| File | Change |
|---|---|
| `src/screens/Purchases.jsx` | Rewritten — workstation shell, entry/view modes, bills drawer, all TP modals preserved |
| `src/components/purchases/PurchaseHeader.jsx` | Rewritten — SupplierPicker, lock UI, `notes`→Reference/Remark, status badge, Enter chain |
| `src/components/purchases/PurchaseItemEntry.jsx` | **New** — replaces PurchaseStockEntry; total→unit price, menu price, focus chain, dup warning |
| `src/components/purchases/PurchaseItemsGrid.jsx` | Rewritten — client column set, READY semantics |
| `src/components/purchases/PurchaseSummary.jsx` | Rewritten — derived counters + charges + derived balance |
| `src/components/purchases/PurchaseActionBar.jsx` | **New** — sticky action bar, entry + view modes |
| `src/components/purchases/SupplierPicker.jsx` | **New** — keyboard supplier typeahead |
| `src/components/purchases/PurchaseStockEntry.jsx` | **Deleted** — superseded by PurchaseItemEntry |

## 3. What remains unchanged

`PurchaseService.js`, `StockService.js`, `ReversalService.js`, `ExciseReportService.js`, `tpParser.js`, `tpPreview.js`, `tpCommit.js`, `electron/ipc/purchases.js`, `electron/ipc/import.js`, `electron/ipc/excise.js`, `electron/preload.js`, `database/schema.js`, all migrations, RBAC (`App.jsx:368` owner/manager guard), all tests.

## 4. Existing backend APIs reused

`purchases.getAll / getById / getSuppliers / addSupplier / lastRates / create / updateStatus / updateTp / delete` · `inventory.getAll` · `menu.getItems` (menu-price lookup) · `importData.pickFile / previewTP / commitTP`. **Zero new IPC.**

## 5. Keyboard workflow

Supplier (Enter picks) → Bill No → Bill Date → Product search (Enter picks highlighted/first) → Qty → Total Price → Unit Rate → Tax% → TP → **Enter adds item** → focus returns to product search. Arrows navigate typeaheads; Escape closes dropdowns only; Tab/Shift+Tab native. No global shortcuts added — nothing fires while typing.

## 6. Purchase price calculation

Operator enters **Qty + Total Purchase Price** → `rate = round(total ÷ qty, 2)` shown live and editable (editing rate back-fills total). Payload unchanged: `rate` = unit rate, `total_amount = qty·rate·(1+tax%/100)` — identical to the previous contract; tax is not double-applied.

## 7. Stock behavior verification

Add Item / Save Draft / Calculate touch **no** stock — lines accumulate in React state; `purchases:create` inserts `status='draft'` always. Posting only via `PurchaseService.confirmPurchase → StockService.addToStore` (store_stock + IN movement). Verified by `purchase-lifecycle.test.js` + `stock.service.test.js` — **all pass**.

## 8. Excise behavior verification

Unchanged — `excise_exempt` checkbox + TP gate (`hasLiquorLines && !tp_number && !excise_exempt` → block confirm). Grid Excise column shows `✓ READY / ! / —` derived from existing semantics; never shows POSTED for drafts. `excise.test.js` — **28/28 pass**.

## 9. TP import verification

`Import TP` → `pickFile → previewTP → reconcile modal → commitTP → drafts` — entire chain and all modals preserved verbatim. `tp-reconciliation.test.js` — **37/37 pass**.

## 10. RBAC verification

Route guard unchanged — `['owner','manager']` (`App.jsx`). No new roles, no bypass.

## 11. Test results

- Purchase/stock/excise/TP suites: **126/126 pass** (`purchase-lifecycle`, `tp-reconciliation`, `phase5.purchase`, `excise`, `stock.service`)
- Full suite: 398 pass / 15 fail — all 15 are **pre-existing backend/environment failures** (`invariants` prod-DB-copy checks, `migration`, `backup`, `phase3/4/6` billing-stock); none import frontend code. No test deleted or weakened.

## 12. Build result

`npx vite build` — **clean**, 2677 modules, no errors.

## 13. Screens/layout implemented

- **Entry mode** — header card → transporter (collapsible) → item composer → bill items grid → summary/charges → sticky action bar
- **View mode** — saved purchase rendered read-only inline; action bar switches to Confirm / Mark Paid / Cancel / Delete / Edit TP
- **Bills drawer** — right slide-over with search/status/supplier/date filters; row click opens the bill

## 14. Intentionally disabled/unimplemented client fields

- **Freight ₹ / Stamp Duty ₹** — rendered disabled; no authoritative columns exist (spec: no migrations)
- **Menu Price** — display-only (menu_items.price → mrp fallback); never written back
- **Auto bill number** — not implemented; no purchase sequence exists (sales `bill_sequences` is a different document)
- **Bill type / Close-Bill state** — no column; Close = leave/discard-draft guard
- **Backdate permission** — no setting exists; date remains freely editable

## 15. Backend work still required (optional, client decision)

`freight`/`stamp_duty`/`balance`/`final_payable` columns · purchase-number sequence · `purchases:update` IPC for draft editing · `settings` flag for backdate permission. None are blockers.

## 16. Known limitations

- Duplicate inventory item → warning + second Enter adds a **separate line** (no merge — backend has no merge semantics)
- Prev/Next navigate the filtered list (newest-first); in entry mode Prev opens the latest bill
- Brand column shows item `category` (no separate brand field exists)
- Drafts can't be edited in place — delete-and-recreate (no `purchases:update` IPC)

## 17. Manual QA checklist

- [ ] Supplier typeahead: type → Enter picks; ✕ clears; +New opens supplier modal
- [ ] Header locks on supplier select; Edit unlocks
- [ ] Product search: name/SCM/barcode/size; arrows + Enter; Esc closes
- [ ] Qty + Total → unit rate auto-fills; editing rate back-fills total
- [ ] Enter on TP adds item; focus returns to search
- [ ] Duplicate item → warning → second Enter adds separate line
- [ ] Grid: Stock ✓ linked / — custom; Excise ✓ liquor+TP / ! liquor no-TP / — kitchen
- [ ] Summary counts live; Balance = total − paid (derived, not saved)
- [ ] Save Draft → list shows draft, **no stock change**
- [ ] SAVE/POST → confirmed, store_stock +qty, IN movements
- [ ] Liquor + no TP + not direct → confirm blocked with toast
- [ ] Bills drawer → click bill → view mode → Confirm/Paid/Cancel/Delete/Edit TP all work
- [ ] Prev/Next navigate bills; New Bill guards unsaved items
- [ ] Import TP → reconcile → commit → drafts appear in drawer
