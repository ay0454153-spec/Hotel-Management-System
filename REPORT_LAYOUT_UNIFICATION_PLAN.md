# REPORT LAYOUT UNIFICATION — IMPLEMENTATION PLAN

> Goal: every printed/exported report in HotelBarDost carries the classic
> "Category Wise Sale Report" discipline — business letterhead → title →
> date range → column rule → category sections → item rows → subtotals →
> grand total — executed at production quality on A4, 80mm, PDF, and
> screen-table parity. Reference: WhatsApp images 2026-12-01 4.37 PM (x3).
>
> Leverage: one descriptor pipeline already feeds everything —
> `reportDoc()` → `genericDoc.js` (A4/PDF/print) + `thermalDoc.js` (80mm)
> + XLSX/CSV. Layout changes land in **two renderer files**, not 30 panels.

---

## 1. TARGET STYLE (distilled from reference)

**Letterhead (A4):**
- Hotel name — centered, large, serif-weight heavy (red in reference; keep
  black — monochrome prints survive any printer)
- Address line — centered
- `Mo.No: xxxxx` + `GSTIN:` — centered, small
- Excise licence line — centered, small
- Report title — centered, underlined
- `From Date: dd-mm-yyyy   To Date: dd-mm-yyyy` — one centered line

**Table:**
- Column header row with a rule under it (no full grid, no grey band)
- `Product Name | Qty | Rate | Amount` grammar for item-level reports
- Category section = left label on its own row (teal in ref — use bold
  black + thin rules; colour is optional and must survive mono printers)
- Item rows: name+size may wrap; numerics stay right-aligned on the row's
  first line — wrap never displaces Qty/Rate/Amount
- Category subtotal — top rule, qty under Qty, amount under Amount
- Grand total — double rule + bold
- Footer: `Generated: dd-mm-yyyy hh:mm` + `HotelBarDost` + `Signature`

**80mm (already live):**
- `≥4`-col tables render two-line rows — name line, numbers line aligned
  under headers. Keep.
- Plain numbers for qty/rate (`9 190 1710`); `₹` only where the doc
  formats it — audit which docs already do this vs over-suffixing.

---

## 2. WHAT CHANGES WHERE

### 2.1 `services/docs/genericDoc.js` — the A4 layout rewrite
- Replace the boxed `.hbox` (name | licence | address cells) with the
  centered letterhead stack (name / address / phone+GSTIN / licence).
- `meta[]` renders as the `From / To / Mode / View` line — keep, but
  present as one line separated by `·` instead of scattered cells.
- Table styling: kill full borders → column-rule style
  (`border-top/bottom` on `th`, hairline row separators, subtotal top
  rule, grand total double rule + inverted or heavy band).
- Multi-table docs (reportDocMulti): head[0] becomes a category band —
  bold-left label with hairline rules above/below (thermalDoc already
  promotes head[0] to a `.band`; port the same treatment to A4).
- Keep `landscape` + `@page`, `thead` repeat, `page-break-inside: avoid`
  on rows; add `break-inside: avoid` on a `tfoot` subtotal row group so
  subtotals never orphan at page tops.
- Footer: `Software: HotelBarDost` + `Signature` + `Generated:` line.

### 2.2 `services/docs/thermalDoc.js` — polish (mostly done)
- ✅ Stacked ≥4-col rows — shipped this session.
- Grand foot already two-line under the band — verify visually.
- Optional: right-shift the numbers line slightly (CSS `padding-left` on
  `.stk` cells) so it reads as a sub-row, matching the reference indent.

### 2.3 `src/utils/reportDoc.js` + `docToCsv/XLSX` — no structural change
- Descriptors already carry title/meta/tables/landscape. No edits.

### 2.4 Panels — column-grammar alignment (only where the family says so)
- Item-level sales reports (Category Details ✅, Item-wise, Brand-wise):
  emit `Product | Qty | Rate | Amount` — Brand-wise currently has 7 cols
  (Size/MRP/Units/Revenue/Cost/Margin) — **keep**: it's a margin report,
  not the sales register; landscape A4 is correct for it. Do not force
  the 4-col grammar where business data needs more.
- Bill/ledger/register families keep their own columns — the *style*
  (letterhead, rules, subtotal/grand-total treatment) is what unifies.

### 2.5 Screens — nothing
- On-screen tables keep their own design system; the unification is the
  **printed/exported** artifact.

---

## 3. ROLLOUT ORDER

1. `genericDoc.js` letterhead + table rules + multi-table band +
   subtotal/grand-total + footer (single edit — propagates to every A4
   print/PDF in the app instantly).
2. Visual pass: print preview on 4 representative docs —
   a 4-col sales doc, an 8-col landscape doc, a reportDocMulti doc
   (Category Details), a 3-col summary doc.
3. `thermalDoc.js` indent polish.
4. Build + restart; eyeball 80mm + A4 side by side vs reference.

## 4. TEST MATRIX (before calling it done)

- 4-col doc — Category-wise Details (the reference itself)
- 8-col landscape — Bar Stock / Bill-wise Sales
- Multi-table — Category Details, Payment-wise Details, Waiter perf
- 3-col summary — Category Summary, Daily Collection
- Long names — `Oaksmith Gold pet 180ml`, `Haywards 2000 can 500ml`
- Big amounts — ₹1,23,456 alignment under Amount
- Empty report, 1-item category, 500+ row report (page breaks +
  repeated thead + non-orphaned subtotals)
- 80mm stacked rows incl. Grand Total band
- CSV/XLSX unchanged (data layer untouched)

## 5. RISK / DO-NOT-TOUCH

- Statutory register docs (`dailyRegister:*`, `excise:*`) have their own
  builders — **leave alone**; their formats are filed documents.
- Receipt/ticket print stacks untouched.
- No calculation, query, or data changes anywhere — pure presentation.
