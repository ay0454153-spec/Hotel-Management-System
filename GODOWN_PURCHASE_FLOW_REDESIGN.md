# Load Godown → Purchase Draft — Flow Redesign

Status: PLANNED (UI/UX only — zero backend/IPC changes needed)

## Current problem

`StockPullModal.jsx` godown mode = one crowded table doing everything at once:
10 columns (✓ Brand Supplier Size Par InGodown Need Cases Last₹ Est₹) grouped by
supplier, footer carrying Par-save / case toggle / Send / 3 export buttons.
The operator's actual mental model is:

> "I'm ordering from DVW → which of DVW's brands are low → type qty + rate →
> TP details → draft → verify against the physical delivery → confirm."

Redesign = stepper that matches that mental model. One supplier per pass
(= one draft per delivery, which is what happens in real life anyway).

## The 4-step flow

```
┌─ 1 SUPPLIER ─┐   ┌─ 2 ORDER ──────────────┐   ┌─ 3 BILL DETAILS ─┐   ┌─ 4 PURCHASE HISTORY ─┐
│ supplier card │→ │ supplier's brands only  │→ │ TP no + direct?   │→ │ Review → Edit →      │
│ grid, pick 1  │   │ qty + rate editable,    │   │ summary → create  │   │ cross-check goods →  │
│               │   │ add-row, keyboard flow  │   │ draft             │   │ Confirm & Post       │
└──────────────┘   └─────────────────────────┘   └──────────────────┘   └──────────────────────┘
```

### Step 1 — Pick supplier

- Card grid of all suppliers, each card shows: name · pinned items count ·
  below-par count · est order ₹. Cards sorted by below-par need desc.
- Resolution per item (unchanged logic, just pre-grouped):
  preferred_supplier_id pin → last-purchase supplier → unassigned.
- **"Unassigned" card** (rose accent) last — rows with no resolved vendor.
  Picking it opens step 2 with a per-row supplier select (same select as
  today, kept only inside this card).
- "+ New supplier" ghost card → reuses the existing supplier add modal.
- Step 2 list for a real supplier card shows ONLY that vendor's brands —
  the giant all-vendors table goes away.

### Step 2 — Order list (supplier-filtered)

Compact table, 8 columns max:

| ✓ | Brand | Size | In Godown | Need (edit) | Cases | Rate ₹ (edit) | Amount |

- Below-par rows pre-checked (unchanged). Need editable (unchanged).
- **Rate becomes an editable input** — prefilled from lastRates, edits feed
  `effNeed * rate` live amount + draft line `rate`.
- **Keyboard-friendly**: Enter on Need → focuses Rate; Enter on Rate →
  next row's Need. ↑/↓ moves rows. Space toggles row ✓ when row focused.
  (Same nav pattern BarStock already uses.)
- **"+ Add item"** row at bottom — typeahead over all liquor items not in
  this order; picking one appends a row (need=0, rate=last rate). On send,
  the item's `preferred_supplier_id` pin learns this supplier — same
  self-teaching as today.
- "Whole cases" toggle stays in this step's footer.
- Store Par: **read-only column** — par editing moves out of this modal
  (it lives in the Bar Stock item edit). Kills the Save Par button +
  parDrafts state entirely.

### Step 3 — Bill details + create draft

- Left: order summary — supplier, N items, total bottles/cases, est ₹.
- Right: compact bill form —
  - TP No + TP date (inputs; maps to existing `tp_number`/`tp_date`)
  - **"No TP — direct/permit buy" checkbox** → `excise_exempt: 1`
    (already supported by purchases:create; shows as DIRECT in history,
    stays out of excise register — same semantics as the entry screen)
  - Invoice no (optional), notes prefilled "Godown indent <dd MMM>"
- Footer: `← Back` | Print/PDF of the order list | **Create draft** (primary).
- On create: purchases.create with supplier + tp fields + items at the
  EDITED rates → toast "Draft created" → choice: "Next supplier" (back to
  step 1) or "Open Purchase History" (navigate — today's behavior).

### Step 4 — Purchase History (existing, small polish)

Already does it: AWAITING REVIEW strip → Review modal / Edit (opens draft
in the entry workstation) / Confirm & Post / Delete. Confirmed+paid get
Edit TP. This is the "brought the liquor home → cross-check → confirm"
step — no rebuild needed, just verify the flow shows:

- edited qty/rate from the modal landed correctly on draft lines,
- TP no carried into the TP column (not '—'),
- excise-exempt drafts show DIRECT.

Optional-later (deferred, already on the backlog): received-vs-ordered
delta column at confirm time.

## What does NOT change

- `purchases.create` payload — same fields, now just also tp_number/tp_date/
  excise_exempt instead of ''/blank. One draft per supplier — unchanged.
- Stock posting still exclusively via Confirm → PurchaseService →
  StockService.addToStore. Never from the modal.
- preferred_supplier_id self-teaching on send — unchanged.
- Counter mode (Load Counter) of StockPullModal — untouched.
- Print/PDF/80mm exports — unchanged, available on the step-2/3 footers.

## Implementation surface

- `src/components/stock/StockPullModal.jsx` — restructure godown mode into
  the 3-step wizard (step state, supplier-cards step, filtered item table
  with editable rates + keyboard nav + add-row typeahead, bill-details
  step). Counter mode left alone.
- No new IPC, no schema change, no service change.
- Small reuse: supplier typeahead + Modal pieces already exist in repo.

## Edge cases

- Supplier picked but zero below-par items → step 2 shows all its brands
  with need=0, operator ticks what they want (identical to today).
- Item with no last rate → rate cell blank, accepts 0; draft is editable
  in the entry workstation anyway.
- Unassigned flow keeps per-row vendor select; choosing vendors there and
  sending creates the drafts grouped by pick (existing grouping logic
  reused on the final create call).
