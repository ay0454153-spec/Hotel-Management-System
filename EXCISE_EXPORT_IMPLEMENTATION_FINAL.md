# EXCISE EXPORT — FINAL IMPLEMENTATION REPORT

Date: 2026-09-10
Scope: Maharashtra State Excise Rules 1969, Rules 15 & 16A — FLR-3A (daily), FL-3 (period/chatai), FLR-4 (monthly return), plus month-wise and litre-wise management reports.

## 1. Architecture

Single authoritative dataset builder — all reports read from one source:

- **`services/excise/ExciseReportService.js`** (new, ~560 lines) — pure JS, no Electron imports. Contains:
  - `buildExciseDataset(db)` — the one authoritative builder. Loads `inventory_items` (is_liquor=1), `stock_movements`, `purchases`, `suppliers`, `bill_items`, `settings`.
  - Movement classification: `receipt` | `sale` | `breakage` | `internal` | `adjustment` | `other_out`.
  - Reversal-pair exclusion: movements flagged `is_reversal=1` plus their `related_movement_id` originals (and `reversal_group_id` siblings) are removed from `movements` and recorded in `excluded` — no phantom sales/receipts.
  - `closingAt(item, date)` — back-calculates stock from `current_stock` minus net movements after the date.
  - `bucketsForRange(item, from, to)` — per-size-map opening/receipts/sales/breakage/exempt/other + TP details.
  - Report data builders: `getDailyRegisterData`, `getChataiData`, `getMonthlyStatementData`, `getLitreStatementData`, `getFLR4Data`.
  - PDF HTML builders: `buildDailyPdfHtml`, `buildChataiPdfHtml`, `buildMonthlyPdfHtml`, `buildLitrePdfHtml`, `buildFlr4PdfHtml` (A4 landscape, offline `printToPDF`, HTML-escaped).
- **`electron/ipc/excise.js`** (rewritten) — thin IPC wrapper; registers `getDailyRegister`, `getMonthlyStatement`, `getChatai`, `getFLR4`, `getLitreStatement` + matching `export*PDF` handlers via `printToPDF` → Downloads folder.
- **`electron/preload.js`** — exposes all handlers on `window.api.excise`.
- **`src/screens/ExciseRegister.jsx`** — tabs: Daily (FL-3A), Monthly (mode selector: Month-wise / Litre-wise / FLR-4), FL-3 Period. Data-quality warning banner on all tabs. CSV export on daily + month-wise.

## 2. Key rules implemented

- **Sales**: `stock_movements` with `movement_type='out'` + `reference_type='bill'` only. Quantity = fractional source bottles, placed under the **source bottle's size column** (e.g. 90ml peg from a 180ml bottle → 0.5 under the 180 column).
- **Receipts**: `movement_type='in'` + `reference_type='purchase'`, with TP number/invoice/supplier from `purchases`. `excise_exempt=1` purchases are excluded from receipts but tracked separately (`exempt_in`) so stock math stays correct.
- **Breakage**: `reason` in {breakage, uttage, wastage, damaged} → separate column, never counted as sales. Uses existing BarStock reason dropdown — no new UI.
- **Reversals**: both legs of a reversal pair excluded entirely.
- **Classification**: `excise_class` × `origin` → sections (spirits-im/imp, wine-im/imp, fermented, mild, unclassified). Missing `excise_class` → "Unclassified" section + warning — never silently guessed.
- **FLR-4**: official rows populated (opening, received, total, received-since-April, sold-month, sold-since-April, closing, breakages); client-format rows with no statutory source left blank. Permit/non-permit split is category-driven (spirits/wine/fermented = permit; mild = non-permit). April cumulative = Apr-1 → month end.
- **Litre-wise**: labelled "Management Summary — Not a Prescribed Excise Form". Litres = bottles × ml ÷ 1000.
- **FL-3 Period**: date rows per classification section, running balances, T.P. column, Bulk Litres column blank.

## 3. Bug found & fixed during testing

`dayBefore()`/`dateRange()` used `toISOString()` which converts to UTC — shifted every date back by the IST offset (opening balances off by one day, chatai day-0 empty). Fixed with local-date formatting (`localDateStr`). Regression-covered by tests M, T and the chatai test.

## 4. Test results

- **`tests/excise.test.js`** (new): **28/28 pass** — covers scenarios A–T: source-size sales (180/90/750 pegs), multi-TP, zero-activity rows, opening=prior-closing, class/origin grouping, unclassified warnings, reversal exclusion (bill + purchase cancel), breakage separation, exempt purchases, chatai running balances, month-wise/litre-wise, FLR-4 official rows + April cumulative + permit split + breakage row, per-item reconciliation (opening + receipts − sales − breakage − other = closing), read-only verification (row counts unchanged after all report builders), PDF HTML escaping.
- **Full suite**: 349 pass / 15 fail — all 15 failures are **pre-existing baseline** in `backup`, `migration`, `invariants` (production-copy tests marked "expected to fail on V1"), `phase3/4/6` billing-stock tests. None touch excise code.
- **Production build**: `npm run build` — Vite + electron-builder NSIS succeeded.

## 5. Safety guarantees

- **Read-only**: report layer performs no writes (verified by test). No historical bills/purchases/movements modified.
- **No new ledger**: reports derive from `stock_movements` + `inventory_items.current_stock` — no secondary source of truth.
- **No migrations** added.
- **No permit inference**, no FLR-6, no excise_class auto-guessing, no cloud dependencies.

## 6. Known limitations / client confirmations outstanding

- FLR-4 non-official rows (e.g. "sold corresponding month last year", wastage allowances) render blank — client-format fields with no statutory data source.
- Permit/non-permit split is category-driven, not per-customer — per plan.
- Items without `excise_class` appear under "Unclassified" with a UI warning; client should set Excise Class + Origin in Bar Stock for accurate columns.
- Manual QA on a production-DB copy recommended before filing: verify FL-3A daily vs physical register for a known busy day, and FLR-4 closing vs stock page.

## 7. Rollback plan

All changes are additive/isolated: revert `services/excise/ExciseReportService.js`, `electron/ipc/excise.js`, the `excise` block in `electron/preload.js`, `src/screens/ExciseRegister.jsx`, and `tests/excise.test.js` via git. No schema or data changes to roll back.
