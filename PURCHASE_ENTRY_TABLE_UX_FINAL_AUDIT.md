# Purchase Entry — Bill Items Table UX Polish (FINAL AUDIT)

**Date:** 2026-09-20 · **Scope:** Frontend table UX only.
**NO BUSINESS LOGIC CHANGED** · **NO DATABASE / IPC / STOCK / EXCISE CHANGES**

---

## 1. What was visually improved

The `Bill Items` grid was rebuilt from a generic data table into a dense POS workstation grid: an informative dark header with live badges, a sticky column header, a structured product cell (icon + name + SCM/meta), category pills, semantic TP/Stock/Excise status badges, restrained row states, inline editing, a teaching empty state, and a compact footer summary. The rest of the screen (header, composer, transporter, summary cards, action bar) is untouched.

## 2. Table structure

`# | Product | Brand/Size | Qty | Purchase | Menu | Total | TP | Stock | Excise | Actions`

- **Header bar** (dark slate): `BILL ITEMS` + badges `[N ITEMS] [QTY] [₹TOTAL]` + right-side `Edit / Delete / Clear All` (Edit/Delete act on the selected row, disabled when none).
- **Sticky `<thead>`** inside a `max-h-72` scroll region — header stays visible while rows scroll.
- **Footer strip**: `N Items · Qty · Stock x/y · Excise x/y · Bill Total ₹`.

## 3. New interactions

- **Row select** — click a row (restrained amber highlight); header Edit/Delete target it.
- **Inline edit** — double-click, Enter on a selected row, or the ✎ action puts Qty / Purchase rate / TP into inline inputs with a live recomputed Total and `✓ save / ✕ cancel`. Only frontend line state changes; `total_amount` recomputes with the same `q·r·(1+tax%/100)` formula.
- **Clear All** — header button → existing unsaved-items confirm guard → clears draft lines.
- **Keyboard** — on a focused row: `↑/↓` move selection, `Enter` edits, `Delete` removes, `Esc` exits edit/selection. Focus is never trapped — after Add Item, focus returns to Product Search (unchanged).

## 4. Status indicator behavior

- **TP** — `[✓ TP]` green pill + number when a line/header TP exists; `[— NO TP]` neutral otherwise (never red — no-TP is valid for direct/exempt).
- **Stock** — `[✓ READY]` for inventory-linked draft lines, `[✓ POSTED]` only when `posted` prop is true (confirmed), `[— N/A]` for custom/unlinked. **A draft never shows POSTED.**
- **Excise** — `[✓ READY]` liquor+linked+TP+not-exempt, `[! ATTENTION]` liquor+linked+no-TP (blocked), `[— N/A]` kitchen/exempt/custom, `[✓ POSTED]` only when confirmed. Pure display of existing derived state — no new excise logic.

## 5. Typography

Title 12px bold · column headers 10px bold uppercase · product 12.5px semibold · secondary meta 10px · numbers 12–13px tabular-nums · Total 13px extrabold · status pills 9px extrabold. Weights limited to 400/500/600/700/800. Existing project font stack — no web font added.

## 6. Color system

Restrained semantic palette on a mostly-neutral body: HotelBarDost **amber** (primary/editing/selected), **emerald** (positive/READY/POSTED), **amber** (warning/ATTENTION), **red** (delete/danger), **sky** (info/KITCHEN/edit), **slate** (neutral/header/footer). Category pills: `LIQUOR` amber, `KITCHEN` sky. Color is confined to pills, badges, and state accents — no full-row coloring ("colorful information", not "rainbow table").

## 7. Keyboard behavior

Typeahead Enter/Escape/arrows remain `stopPropagation`'d (unchanged). Table row keys only fire when a row has focus — they do not intercept the composer or global POS shortcuts. Esc safely exits edit/selection.

## 8. Responsive behavior

Fixed column widths + `truncate` on long product/meta text keep the grid stable at 1366×768 / 1440×900 / 1920×1080. The scroll region caps height so the action bar stays reachable. Numeric columns right-aligned, status/actions centered, text left — consistent professional alignment.

## 9. Files changed

| File | Change |
|---|---|
| `src/components/purchases/PurchaseItemsGrid.jsx` | Full rewrite — all table UX above |
| `src/screens/Purchases.jsx` | Added `scm_item_code` to committed line (display only); replaced `editLine` with `updateLine` (inline, recomputes `total_amount`) + `clearAllLines` (guarded); rewired grid props (`onUpdateLine`/`onClearAll`/`posted`) |

## 10. Backend files untouched

`PurchaseService`, `StockService`, `ReversalService`, `ExciseReportService`, TP import chain, all IPC handlers, `preload.js`, schema, migrations, RBAC — **unchanged**. Purchase payload identical (`rate` = unit rate, `total_amount` = tax-inclusive line total).

## 11. Test results

126/126 purchase/stock/excise/TP tests pass (`purchase-lifecycle` 12, `tp-reconciliation` 37, `phase5.purchase` 28, `excise` 28, `stock.service` 21). Zero effect on draft creation, confirmation, stock posting, cancellation, reversal, TP import, excise, payment status, RBAC.

## 12. Build result

`npx vite build` — **clean**, 2677 modules, no errors.

## 13. Remaining UX limitations

- **No Duplicate action** — not previously supported; per spec it was not added. Edit + Delete only.
- **Inline edit covers Qty / rate / TP only** — changing product, batch, MRP, tax, or unit uses delete + re-add (composer holds full field set).
- **POSTED badge** is wired via a `posted` prop but the grid currently renders only in entry (draft) mode, so it always shows READY today; POSTED appears automatically if the grid is reused for a confirmed view.
- **Menu price** is display-only (lock glyph) — not editable by design.
- Interactive feel (hover smoothness, focus ring visibility, real keyboard flow) should be confirmed in a live operator pass.
