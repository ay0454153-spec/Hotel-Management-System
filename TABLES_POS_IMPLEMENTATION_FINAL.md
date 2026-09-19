# T11 — Tables + POS Visual UX Redesign — Implementation Report

**Date:** 2026-09-18 · **Source of truth:** `TABLES_POS_VISUAL_UX_AUDIT.md`
**Scope:** Frontend UI + one-time client table-data insert. No business logic, IPC, preload, schema, tax, stock, KOT, payment, or cart-key changes.

---

## 1. Executive Summary

All planned work implemented:

- **28 client tables created** in the prod DB (Zopdi/Garden/Hall/Parcel) with backup + integrity check.
- **Tables screen** gained group filter tabs, client-side table search, compact Add Table, natural ordering, responsive card grid, and icon+text status badges with real elapsed time.
- **POS screen** is now a full-width three-zone workspace: global sidebar hidden on `/pos/*`, category rail on the left, responsive menu grid center, cart right with self-labeling identity block.
- **P0 keyboard fix:** arrow navigation now reads the real rendered column count — the hardcoded ±3 assumption is gone.
- Build clean; tests at baseline (281/15); app launches and loads the 40-table DB.

## 2. Files Changed

| File | Change |
|---|---|
| `src/App.jsx` | `isPosRoute` check — `<Sidebar/>` skipped on `/pos/*` |
| `src/screens/TablesScreen.jsx` | `activeGroup` + `tableSearch` state, `naturalTableSort`, `visibleAreaGroups` memo, group tabs + search + compact Add Table toolbar |
| `src/components/pos/TableGrid.jsx` | `STATUS_META` (icon+label per state), tile redesign (16px name, status icon, text badge, elapsed from `order_created_at`), responsive `auto-fill minmax(140px,1fr)` grid, empty-filter state |
| `src/components/pos/MenuBrowser.jsx` | Horizontal pills → fixed left category rail (190px, icon+label+count, amber active + left border); item grid → `auto-fill minmax(150px,1fr)` + `data-menu-grid` |
| `src/screens/PosScreen.jsx` | `getMenuColumnCount()` runtime column detection for ↑/↓ nav; cart default width 240→300; header elapsed chip + F1 Help button; `selectedTable` passed to CartPanel; `date-fns` import; stray `}` fix |
| `src/components/pos/CartPanel.jsx` | `selectedTable` prop + identity block (table/group/seats or quick-bill type) at top of cart |
| `scripts/t11-create-tables.js` | One-time table insert script (backup → quick_check → insert missing → verify) |

**Not changed:** `posCartRegistry` (keys intact: `table.id` / `'takeaway'` / `'delivery'`, sent-map `line_key || menu_item_id`), all services, IPC, preload, schema, `samindra_col_widths` / `samindra_pos_view_mode` keys.

## 3. Tables Created

Executed `scripts/t11-create-tables.js` against `%APPDATA%\samindra\samindra.db` (app closed):

- **Backup:** `samindra-pre-t11-tables-2026-09-18T11-22-33.db` — `quick_check` = `ok`
- **Inserted:** 28 · **Skipped (already existed):** 0
- **Capacity:** 4 (existing default; no client capacity data provided)
- **Status:** `available` · Existing 12 tables untouched

| Group | floor_name | Count | Numbers |
|---|---|---|---|
| Zopdi | `Zopdi` | 4 | Z1–Z4 |
| Garden | `Garden` | 10 | G1–G10 |
| Hall | `Hall` | 10 | H1–H10 |
| Parcel | `Parcel` | 4 | P1–P4 |

**Total tables in DB: 40** (12 existing + 28 new). Verified via post-insert GROUP_CONCAT query.

## 4. Table Grouping

`floor_name` is the group key (no schema change). Group tabs render from `areaGroups` (real data — Zopdi/Garden/Hall/Parcel/Ground Floor appear automatically). Labels show full names; cards show Z1/G1/H1/P1.

## 5. Tables Screen Redesign

New hierarchy: TopBar → group tabs + search + actions → status summary → quick bill → grouped responsive grid. Add Table is now a compact button (not full-width).

## 6. Table Search

Client-side filter on `table_number`, case-insensitive substring. Composes with group filter (Garden + "G1" → only G1). No backend endpoint added.

## 7. Group Navigation

`[All] [Ground Floor] [Garden] [Hall] [Parcel] [Zopdi]` — data-driven (any `floor_name` with tables appears). Active group = amber fill; All = dark. Per-group headers show `N tables · M running ₹value`.

## 8. Table Status UX

Every state now has icon + text badge + color (never color alone):

| State | Icon | Badge |
|---|---|---|
| available | ○ Circle | FREE |
| occupied | ● CircleDot | OCCUPIED |
| billing | ◐ Clock | BILL READY |
| reserved | ◆ Bookmark | RESERVED |

Elapsed time now uses `order_created_at` (real order time) with local-cart start as fallback — previously only local carts showed elapsed. `inactive` remains unexposed (unreachable per schema CHECK).

## 9. POS Full-Width Redesign

`AppShell` hides `<Sidebar/>` when `location.pathname.startsWith('/pos/')`. POS gets full width; `← Tables` remains the escape path. Sidebar unchanged on `/tables`, `/dashboard`, and all management screens.

## 10. Sidebar Behavior

Single conditional render in `App.jsx` — no route/guard changes. Verified pattern: `/pos/table/:id` and `/pos/quick/:type` both match `/pos/`.

## 11. Category Rail

Left rail (190px, independent scroll): `All` + every category with `{icon} {name}` + item count. Active = amber-50 bg + amber left border + bold. Driven by real `categories` data + `sort_order` — nothing hardcoded. Liquor stays one rail entry; family pills remain a second-level row in the center.

## 12. Menu Redesign

Item cards unchanged (name 13px bold, price 15px extrabold, 40px + button, NO PRICE/NO STOCK badges, in-cart count, green left border). Liquor brand→variation modal flow preserved.

## 13. Responsive Grid

- Table tiles: `repeat(auto-fill, minmax(140px, 1fr))`
- Menu items: `repeat(auto-fill, minmax(150px, 1fr))`
- Columns scale with viewport — no more fixed 3.

## 14. Keyboard Navigation Correction

`getMenuColumnCount()` reads `getComputedStyle(grid).gridTemplateColumns` at keypress time → ↑/↓ step by the real column count (3, 4, 5…). Fallback 3 if grid absent. All other shortcuts unchanged (F2, /, Enter, +/−, Del, F4, F8, F9, F10, Ctrl+T/D, F1/?, barcode HID).

## 15. Cart Redesign

Default width 240→**300px** (resize range 200–380 and `samindra_col_widths` persistence unchanged). New identity block at top: table number + `floor · seats` (or Takeaway/Delivery + customer) + "CURRENT BILL" label. Totals/action hierarchy unchanged.

## 16. Customer/Khata Preservation

`CustomerModal`, khata search/link, pending-khata warning — untouched.

## 17. Liquor Flow Preservation

Variation modal, peg sizes, bartender selector, stock gating — untouched. **Known data issue preserved (not fixed):** ~152 liquor items in family-named categories (Beer/Gin/Rum/Vodka/Whisky/Wine) are reachable only via All/search — they don't appear under the Liquor rail entry (which reads `category_id = Liquor`, 44 items). Classification unchanged per instructions; flagged for client decision.

## 18. Quick Bill Preservation

Takeaway/Delivery cards unchanged in position/logic; same PosScreen workspace; Ctrl+T/D intact.

## 19. Cart Isolation Verification

Cart keys unchanged (`table.id` / `'takeaway'` / `'delivery'`). Registry module untouched. Isolation is structural — G1/G2 carts can't bleed because keys are table ids. Manual verify: add item on G1 → back → add on G2 → back → G1 cart intact.

## 20. Build Result

`npx vite build` — **PASS** (2659 modules, 25.4s, no errors).

## 21. Test Result

`npx vitest run` — **281 passed / 15 failed** = exact baseline. Zero regressions.

## 22. Runtime QA

- App launched via `npm run dev` — main process up, DB validated, 40 tables loaded, no crash.
- **Pending your visual pass** on the running app: 1366×768 / 1440×900 / 1920×1080 layouts, arrow-nav at each width, E2E flows (KOT delta, bill, payment, print/share), cart isolation, scanner.

## 23. Known Limitations

- Liquor family-category items not browsable under Liquor rail entry (pre-existing data/classification issue — §17).
- `inactive` status is dead code (schema CHECK excludes it) — not surfaced.
- `floor_name` remains free text — a typo in Add Table creates a stray group tab.
- Add Table is one-at-a-time (28 were inserted via script).

## 24. Remaining Issues

- Visual/E2E QA on the running app is the last gate before handover.
- Optional follow-ups: constrain floor_name input, bulk-add UI, rail keyboard nav.

## 25. Rollback

- **DB:** restore `samindra-pre-t11-tables-2026-09-18T11-22-33.db` (or delete the 28 rows: `DELETE FROM tables WHERE floor_name IN ('Zopdi','Garden','Hall','Parcel')`).
- **Code:** `git checkout` the 6 modified files; no migrations, no persisted key changes.
