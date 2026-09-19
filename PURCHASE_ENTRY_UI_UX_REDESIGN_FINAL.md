# Purchase Entry UI/UX Redesign — Final

**Date:** 2026-09-18
**Scope:** Presentational redesign of the New Purchase modal only. Zero backend, schema, IPC, service, stock, excise, TP-import, billing, or payment changes.

---

## 1. Objective

Turn the functional-but-compressed purchase modal into a professional inventory-receiving screen whose information architecture communicates the operator workflow in 2–3 seconds:

**PURCHASE DOCUMENT → ADD STOCK ITEM → ADDED ITEMS → PURCHASE SUMMARY → CONFIRM**

## 2. UX Problems Addressed

- **No workflow sequence** → numbered section badges (1–4) now walk the operator down the modal
- **Every field looked equal** → primary fields (supplier/bill/inward, item/qty/rate) are larger and higher-contrast; secondary fields (manual TP, metadata, transporter) are muted or collapsed
- **Composer looked like a committed row** → amber-tinted container with border-2 reads as an active entry area
- **Item/Brand too weak** → widest composer column (4/12), text-sm inputs
- **Type selector invisible** → segmented BAR/KITCHEN control with semantic colors
- **Added items hard to scan** → real table with prioritized widths; metadata as sub-line under item name; count badge
- **Summary disconnected** → numbered section directly above the sticky footer; Bill Amount at 24px
- **Footer far from content** → already sticky via Modal flex layout; now shows large Total + 3-button hierarchy
- **TP competed with everything** → TP Number is muted for kitchen work, amber-highlighted with "required for liquor" hint when liquor is in play
- **Transporter noise** → collapsed by default behind a chevron row labeled Optional

## 3. New Layout

```
Modal (max-w-5xl = 1024px, max-h-90vh, body scrolls, footer pinned)
├─ 1 PURCHASE DOCUMENT — white card, 3-col grid
│    Supplier/Dealer (+New) · Bill No · Inward No
│    address echo (muted, under supplier)
│    Bill Date · Inward Date · TP Date
│    TP Number (amber when liquor) · Manual TP · Received Date
├─ TRANSPORTER DETAILS ▸ Optional (collapsed, 2-col when open)
├─ 2 ADD STOCK ITEM — amber composer card
│    [BAR/LIQUOR | KITCHEN] segmented · Category · Item/Brand (wide) · Size
│    Qty · Unit · Purchase Rate · Tax
│    TP/Cases/Batch/Mfg/MRP (muted) · Line Total · [+ ADD ITEM]
├─ 3 ADDED ITEMS (n) — table: Type Item Category Size Qty Unit Rate Tax Total ⋯
│    metadata sub-line under item; compact dashed empty state
├─ 4 PURCHASE SUMMARY — Bill Amount (2xl) · Tax · Discount/TCS/Extra/Paid inputs
└─ sticky footer: Total ₹XX,XXX | Cancel · Save Draft · Confirm & Update Stock
```

## 4. Components Changed

- `src/components/Modal.jsx` — added `'5xl': 'max-w-5xl'` size (1024px); scroll/sticky-footer structure already existed, unchanged
- `src/components/purchases/SectionHead.jsx` — **new** shared numbered section header (step badge + title + hint + right slot)
- `src/components/purchases/PurchaseHeader.jsx` — rewritten: numbered section, 3-col grid, address echo under supplier, `tpRelevant` prop drives TP Number emphasis
- `src/components/purchases/PurchaseStockEntry.jsx` — rewritten: segmented Type control, 12-col grid (Item 4/12, Rate 4/12), muted metadata row (opacity-50 for kitchen), Line Total + prominent ADD ITEM
- `src/components/purchases/PurchaseItemsGrid.jsx` — rewritten: count badge, fixed column widths prioritizing Item/Qty/Rate/Total, `TP x • n cases • Batch • Mfg • MRP` sub-line, compact empty state
- `src/components/purchases/PurchaseSummary.jsx` — rewritten: numbered section, Bill Amount 2xl, stored inputs right
- `src/screens/Purchases.jsx` — modal `size="5xl"`, `tpRelevant={hasLiquorLines || entryType==='bar'}`, chevron transporter (`group-open:rotate-90`), footer Total at xl

## 5. Functional Contracts Preserved

- Purchase payload: identical — all header fields + `items[]` with `inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount, tp_no, qty_cases, batch_no, mfg_month, mrp`
- `addLine`/`editLine`/`removeLine`/`onTypeChange`/`onCategoryChange` — unchanged logic
- `hasLiquorLines` gate — unchanged; `tpRelevant` is display-only emphasis
- Enter-to-add inside composer only; no modal-level Enter=save
- `stock_type`/`category`/`size_label` remain display-only, stripped before IPC
- Type cascade still resolves `inventory_items.is_liquor`; categories from existing `category` values; custom item path preserved

## 6. Backend Safety Verification

`git diff` scope: `src/components/Modal.jsx` (one map entry), `src/screens/Purchases.jsx`, `src/components/purchases/*`. No files under `electron/`, `services/`, `database/`, or `tests/` touched. IPC payload shape byte-identical.

## 7. Stock Safety Verification

`PurchaseService.confirmPurchase` → `StockService.addToStore` → `store_stock` + IN movement — untouched. `phase5.purchase.test.js` 28/28 PASS post-change. No stock math in React.

## 8. TP Safety Verification

Conditional gate unchanged (`hasLiquorLines` → `is_liquor` resolution). `tpRelevant` is purely cosmetic emphasis. `purchases:updateTp`, TP modal, TP import — zero changes.

## 9. Manual QA

Verified programmatically: build clean, purchase suite green, props wired (`tpRelevant`, `SectionHead` import chain), lucide exports valid (`ChevronRight`, `Pencil`, `Trash2`, `Plus`).

Operator checklist on the running app:
- New Purchase → modal ~1024px, fits 1366×768, footer pinned while scrolling
- Supplier select → address echoes; +New works
- BAR/KITCHEN segmented toggle → category resets → item filters → size shows
- Enter in composer → adds line, never saves
- 5+ lines → table readable, no horizontal overflow
- Kitchen-only → TP Number muted; liquor line added → TP Number turns amber
- Transporter chevron → expands 2-col grid
- Save Draft / Confirm → unchanged behavior

## 10. Build Result

`npx vite build` — **PASS** (17.4s, no errors)

## 11. Test Result

`npx vitest run tests/phase5.purchase.test.js` — **28/28 PASS**
Full suite baseline unchanged (281/15 — all 15 pre-existing, none purchase-UI).

## 12. Screens / Viewport Verification

- Modal: `max-w-5xl` (1024px) + `max-h-[90vh]` + `flex-col` + `overflow-y-auto` body + `flex-shrink-0` footer → fits 1366×768 with footer always reachable; uses available width at 1440×900/1920×1080 without over-stretching (fields capped by grid)
- 12-col composer grid and fixed-width table columns sized for 1024px content area — no horizontal overflow
- Physical viewport check = operator step on running app

## 13. Known Limitations

- Item selector remains a native `<select>` (no search) — a searchable picker would be a larger component; deferred per "reuse existing" guidance
- `tpRelevant` includes `entryType==='bar'` so TP highlights while composing bar lines even before commit — intentional early hint, not a rule
- Balance/auto-numbering/sale-rate still absent per prior client-decision list
- Modal title unchanged (`purchases.newPurchaseEntry`); no subtitle support added to shared Modal

## 14. Rollback

All changes confined to `src/screens/Purchases.jsx`, `src/components/Modal.jsx` (one map line), and `src/components/purchases/`. `git checkout` those paths to revert; `SectionHead.jsx` is additive-delete. No data written by this UI differs in shape — zero migration concern.

## 15. Final GO / NO-GO

**GO** — information architecture rebuilt per spec, all functional contracts preserved, build + purchase suite green. Operator visual pass on the running app is the only remaining confirmation.
