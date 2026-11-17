# Bar Stock — Explicit Export Scope Plan

## Goal
Make Bar Stock export explicit instead of implicit: operator picks the scope
(all items / one category / one brand / current view) before choosing the
format — so nobody needs to know that the category chips silently drive the
export. Optionally add the blank **count sheet** format the clients actually
fill by hand (the 16-Nov CSV layout: TP Counter / TP Godown / NTP Counter /
NTP Godown / Adjustment).

## Current state (audited)
- `ExportMenu` (toolbar) exports `stockDoc` built from `filteredItems`/`orderedItems`.
- Filter chips + search + pool pills scope it implicitly — works, but invisible to operators.
- Columns today: Brand, Category, Size, Store, Counter, Total, Min, Health.
- No explicit scope picker; no count-sheet format; no TP/NTP split columns.

## Design
One new modal, BarStock-only; `ExportMenu` and every other screen untouched.

### 1. `src/components/stock/StockExportModal.jsx` (new, ~220 lines)
Opens when the Export button is clicked (button stays visually the same —
just opens the modal instead of the dropdown; or keep the dropdown and add a
`Choose scope…` entry via ExportMenu's `extra` prop — decide at build; modal
is the cleaner single path).

**Step 1 — Scope (radio):**
- `As shown on screen` (default — exact current behaviour; shows active
  filter/search/pool summary + row count).
- `All liquor items` (N rows, ignores chips/search).
- `Category` → dropdown populated from `catList` (already computed) — IMFL,
  MML, Wines, Fermated Laquors, Mild Laqour…
- `Single brand` → search box filtering `items` by name/display_name (≤25
  results, radio pick) — covers any one SKU or brand family.

**Step 2 — Sheet type (radio, bar scope only):**
- `Stock report` — existing columns (Brand/Category/Size/Store/Counter/
  Total/Min/Health) + totals footer.
- `Count sheet (blank)` — physical-count layout matching the client's
  register: `Brand | Category | Size | TP Counter | TP Godown | NTP Counter
  | NTP Godown | Adjustment` — count columns BLANK for handwriting. Title
  meta carries the date + "Physical count — fill by hand".
  - Optional sub-toggle `pre-fill with current figures` fills the TP/NTP
    split from `getStockPools`-equivalent data already on the item rows
    (displayItems carries pool fields — verify field names at build;
    fallback: leave blank, no IPC needed).

**Step 3 — Format (buttons):** CSV, Excel (.xlsx), PDF (A4), Print,
Copy for Excel — same IPC calls ExportMenu makes (`docs.saveCsv/saveXlsx/
pdf/print`, `docToCsv`); reuse `reportDoc` + `docFileName` so output is
identical in style to every other export.

Doc title encodes scope: `Bar Stock — IMFL`, `Bar Stock — Royal Stag`,
`Bar Count Sheet — 2026-11-17` etc.

### 2. `BarStock.jsx` edits (small)
- Import + render `<StockExportModal>`; new `showExport` state.
- Toolbar Export button → `setShowExport(true)` (either replace the
  `ExportMenu` render or keep `ExportMenu` and move it into the modal's
  format step — simplest is a local modal calling the same `window.api.docs.*`
  methods, keeping `ExportMenu` only for screens that don't need scope).
- Row sources already exist: `items`, `displayItems`, `filteredItems`,
  `orderedItems`, `catList`, `catCounts` — no new data fetching.
- `modalOpen` keydown guard: add `showExport` to the list (line ~1536).

## Non-goals / unchanged
- No schema, IPC, or `inventory:*` changes. Read-only feature.
- `ExportMenu` component untouched — every other screen keeps current UX.
- Zero Stock and Opening Stock flows unchanged.
- Count sheet remains export-only — importing that 4-column TP/NTP format is
  a separate feature (Opening Stock file tab expects Name|Qty|Open-ml today).

## Edge cases
- `hide_non_tp` mode: count-sheet TP/NTP columns collapse to
  `Counter | Godown | Adjustment` (NTP hidden — matches screen semantics).
- Category with 0 items: disable in dropdown or show "0 items" count.
- Brand search with 0 hits: "no match" empty state, export disabled.
- Count sheet ordering = register order (`daily_register_items.sort_order`
  if available on the item row, else screen order) — verify at build.
- Filename: reuse `docFileName(doc, dateTag)` — scope lands in the title
  portion so `Bar-Stock-IMFL-2026-11-17.csv` etc.

## Manual QA checklist
- All / each category / single brand → row counts match the chips.
- Totals footer sums match on-screen numbers per scope.
- Count sheet renders blank count columns; pre-fill toggle fills split.
- CSV opens correctly in Excel (BOM path already in saveTextWithDialog).
- hide_non_tp on/off → correct column sets.
- Modal doesn't break arrow-key row nav (modalOpen guard).

## Effort
~1 component + ~20 lines in BarStock.jsx. No build/backend work beyond
`vite build` + `node --check`.
