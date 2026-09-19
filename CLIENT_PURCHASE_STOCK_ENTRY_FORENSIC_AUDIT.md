# CLIENT PURCHASE / STOCK ENTRY FORENSIC AUDIT

**Date:** 2026-09-18
**Type:** Read-only forensic audit. No code, schema, migration, or data was modified.
**Reference:** Client legacy "Data Entry / Stock Entry" screenshot (HOTEL DEEPAK) — UX reference only; its calculations were not assumed correct.

---

## 1. Executive Finding

**HotelBarDost already implements ~85% of the client's requested workflow.** Every field on the reference screen exists in the current data model except a per-line "Menu Sale Rate" and a computed "Balance Amount". The gap is almost entirely **UX shape**, not capability:

- The reference is a *boxed header + single-line entry + committed grid + computed summary* workflow.
- HotelBarDost is a *modal with an editable multi-row grid + stored-but-uncomputed summary fields*.

**Three real functional gaps found:**
1. `paid_amount`, `discount_amount`, `tcs_percent`, `extra_charges` are **stored but never computed** — `total_amount` = Σ line totals only; there is no Balance field.
2. **TP No is mandatory for ALL confirmations** — including pure kitchen purchases (`Purchases.jsx:116`, `openConfirmPurchase`). The reference treats TP as liquor-only.
3. **No sale-rate capture at purchase time** — `purchase_items` has no sale-rate column; sale price lives only on `menu_items.price`.

**Two safety findings:**
- `purchases:updateTp` has **no status guard** — TP number/date are mutable after confirmation, weakening the excise audit trail.
- `qty_cases` and `purchase_unit→consumption_unit` conversion are **stored but not used in stock math** — `quantity` is added to `store_stock` verbatim.

**Verdict: GO for a UI-layer redesign of the purchase entry screen using existing fields, plus a small set of clearly-scoped decisions (Section 20). No backend or schema change is required for the core workflow.**

---

## 2. Current Purchase Architecture

```
src/screens/Purchases.jsx (512 lines — list + all modals)
        │  window.api.purchases.* / window.api.importData.*
        ▼
electron/preload.js  →  electron/ipc/purchases.js
        │                     electron/ipc/import.js (TP file import)
        ▼
services/commercial/PurchaseService.js
        ├── services/stock/StockService.js      (addToStore → store_stock + IN movement)
        └── services/commercial/ReversalService.js (cancel → reversal movements)
        ▼
database: purchases · purchase_items · suppliers · inventory_items · stock_movements
        ▼
electron/ipc/excise.js  (reads purchases via stock_movements for daily register)
```

Two entry paths exist for purchases:
- **Manual** — New Purchase modal → draft → confirm.
- **TP Import** — SCM `TPDetails.xls` (HTML table) → `tpParser.js` → preview → `import:commitTP` → **draft** purchases (one per Auto TP No) → confirm via normal flow.

---

## 3. Current Purchase UI

### Purchase list (`Purchases.jsx`)
- Columns: Invoice No (falls back to `PO-XXXX`), TP No, Supplier, Date, Total, Status, Actions.
- Search box: invoice / TP / supplier.
- Row actions (hover): View modal; **Confirm** button on drafts only.
- Header actions: **Import TP**, **New Purchase**.

### New Purchase modal (size 3xl)
- **Row 1:** Supplier `<select>` + "+ New" supplier button · Invoice Number.
- **Row 2:** TP Number · TP Date · Invoice Date.
- **"TP / Inward Details" box:** Manual TP No · Received Date · Inward No · Inward Date · Paid Amount · Discount · TCS % · Extra Charges.
- **"Transporter Details" collapsible:** name, vehicle no, driver name/mobile/license, route, city, address.
- **Line grid** (editable rows): Item `<select>` with **optgroups `🍶 Bar / Liquor` (is_liquor=1) and `🥬 Kitchen / Food` (is_liquor=0)** + free-text fallback · Qty · Unit · Rate · Tax% · computed Total · per-line second row: Line TP No, Qty (Cases), Batch No, Mfg Month, MRP.
- **Footer:** live `Total` (Σ line totals) · Save Draft · **Confirm & Update Stock**.
- Line total formula: `qty × rate × (1 + tax%/100)` — **tax-inclusive**.

### Other modals
- **Add Supplier:** name, phone, email, address, GSTIN, SCM party code, district.
- **View Purchase:** supplier/invoice/TP/status header + items table + grand total.
- **Confirm-with-TP modal:** shown when confirming a draft that lacks `tp_number` — TP mandatory.
- **TP Import preview:** per-TP purchase cards (party, lines with size/qty/batch/MRP/B.L./match badges) → creates drafts; duplicate-TP notice modal.

---

## 4. Client Reference Workflow

From the screenshot: boxed dealer header (Dealer Name, Address, Bill No, Inward No, Bill Date, Inward Dt) → single stock-entry line (Stock Category, Item Name, Brand, Qty, Purchase Price, Menu Sale Rate, Tax %, Total, TP No "only for liquor") → committed multi-line grid → computed footer (Bill Amount, Tax 25% + TCS/SC, Disc/Stamp, Paid, **Balance**) → record navigation (Previous/Next/Delete/Add New Bill).

---

## 5. Field-by-Field Comparison

| Client Requirement | Current HotelBarDost | Exists? | Component / Column | Current Behavior | Gap | Risk |
|---|---|---|---|---|---|---|
| Dealer Name | Supplier select + add | **A** | `suppliers.name` | Dropdown + inline add | None | — |
| Dealer Address | On supplier record | **C** | `suppliers.address` | Stored, shown in supplier modal only — not echoed in purchase header | Minor UX | — |
| Bill No. | `invoice_number` | **A** | `purchases.invoice_number` | Manual text, optional, no sequence/uniqueness | No auto-number | Low |
| Inward No. | `inward_no` | **A** | `purchases.inward_no` | Manual text, optional | No auto-number | Low |
| Bill Date | `invoice_date` | **A** | date input, defaults today | Manual | None | — |
| Inward Date | `inward_date` (+`received_date`) | **A** | date inputs | Manual | Two similar fields — clarify which maps | Low |
| Stock Category | `inventory_items.category` (free text) | **B** | item picker optgroups only | No explicit category dropdown per line | Category-first picker missing | Low |
| Kitchen / Bar | `inventory_items.is_liquor` | **A** | optgroups `🍶 Bar`/`🥬 Kitchen`; `inventory:getAll('liquor'/'kitchen')` | Classification exists and is already surfaced | None — already implemented | — |
| Stock Item Name | `purchase_items.item_name` + picker | **A** | inventory select or free text | Linked or unlinked lines both allowed | None | — |
| Brand Name | — | **E** | no `brand` column | `inventory_items.name` carries brand; `category` carries family | Brand is conflated into item name | Low |
| Qty (Stock) | `quantity` + `unit` | **A** | `purchase_items.quantity/unit` | Posted verbatim to `store_stock` | `qty_cases` not multiplied in | **Med** — case math is manual |
| Purchase Price | `rate` | **A** | `purchase_items.rate` | Manual | None | — |
| Menu Sale Rate | — | **E** | no column; `menu_items.price` is separate | Cannot capture/review sale rate at purchase | Real gap | Low |
| Tax % | `tax_percent` per line | **A** | `purchase_items.tax_percent` | Manual %, included in line total | None | — |
| Total Amount | `total_amount` per line | **A** | computed `qty×rate×(1+tax%)` | Auto per line | None | — |
| TP No (liquor) | `tp_number` header + `tp_no` line + `manual_tp_no` | **A/B** | required for **all** confirms | Over-enforced vs reference (liquor-only) | Should be conditional | **Med** |
| Multi-line grid | Editable rows grid | **A** | line rows + add/remove | Equivalent capability, different shape | UX shape only | — |
| Bill Amount | `subtotal`/`total_amount` | **A** | Σ line totals | Auto | None | — |
| Tax/charges summary | `tax_amount` stored; `tcs_percent`, `extra_charges` stored | **B** | stored, **not computed into any total** | No summary math | Real gap | Med |
| Discount/Stamp | `discount_amount` | **B** | stored, not computed | No deduction math | Real gap | Med |
| Paid Amount | `paid_amount` | **B** | stored, not computed | No balance math | Real gap | Med |
| **Balance Amount** | — | **E** | no field, no calc | Not implemented | Real gap | Med |
| Auto stock update | Confirm → `store_stock` + IN movement | **A** | `PurchaseService.confirmPurchase` | Atomic, validated | None | — |
| Auto TP/bill/inward numbering | — | **E** | no sequences exist | All manual | Client decision needed | — |

Legend: **A** fully functional · **B** partial · **C** stored not exposed · **D** UI-only · **E** absent.

---

## 6. Current Database Model

### `purchases` (header) — schema.js:224 + migration cols (db.js:596+)
| Column | Type | Null | Meaning / usage |
|---|---|---|---|
| supplier_id | INT FK→suppliers (SET NULL) | ✓ | Dealer link — authoritative |
| invoice_number | TEXT '' | ✓ | Supplier bill no — manual |
| tp_number | TEXT '' | ✓ | TP permit no — manual/imported; **required at confirm (UI)** |
| tp_date | TEXT '' | ✓ | TP date |
| invoice_date | TEXT default today | ✓ | Bill date |
| due_date | TEXT '' | ✓ | Payment due — stored, unused |
| subtotal / tax_amount / total_amount | REAL | — | Σ lines / Σ line tax / = subtotal (tax-inclusive) |
| status | TEXT CHECK | — | draft→confirmed→paid; confirmed→cancelled |
| manual_tp_no, received_date, inward_no, inward_date | TEXT | ✓ | TP/inward block — manual |
| paid_amount, discount_amount, tcs_percent, extra_charges | REAL | — | **Stored, never computed** |
| transporter_* (8 cols) | TEXT | ✓ | Transport block — manual |
| created_by | INT FK→users | ✓ | Audit |

### `purchase_items` (line) — schema.js:257
| Column | Type | Null | Meaning |
|---|---|---|---|
| purchase_id | INT FK CASCADE | — | Header link |
| inventory_item_id | INT FK SET NULL | ✓ | **NULL = non-stock line (skipped at confirm)** |
| item_name | TEXT | — | Display name snapshot |
| quantity / unit | REAL / TEXT | — | Posted verbatim to store_stock |
| rate / tax_percent / total_amount | REAL | — | Price, line tax %, tax-inclusive line total |
| tp_no | TEXT | ✓ | Per-line TP (set from TP import) |
| qty_cases | REAL | ✓ | **Stored, not used in stock math** |
| batch_no, mfg_month, mrp | — | ✓ | Liquor metadata from TP import |

### `suppliers` — schema.js:214 (+ phone/email via migration)
`name, address, gstin, scm_party_code, district, phone, email` — SCM code enables TP-import matching.

### `inventory_items` — schema.js:169
`name, category` (free-text family), `current_stock` (legacy display), **`store_stock`, `counter_stock` (authoritative — logical = store+counter)**, `unit, min_stock_level, cost_per_unit, is_liquor, bottle_size_ml, case_size, mrp, abv_percent, scm_item_code, excise_class, origin, purchase_unit, consumption_unit, conversion_qty, commission_*`.

### `stock_movements` — schema.js:197
`movement_type ∈ in/out/adjustment/issue_to_counter/return_to_store`, `reference_type/id`, `purchase_item_id`, `is_reversal`, `related_movement_id`, `reversal_group_id` — full audit trail; purchase receipts are `type='in', reference_type='purchase'`.

---

## 7. Kitchen / Bar Classification

**Already implemented — via `inventory_items.is_liquor`:**

- `is_liquor=1` → Bar: `BarStock.jsx`, `inventory:getAll('liquor')`, excise register, peg/counter-stock path.
- `is_liquor=0` → Kitchen: `KitchenStock.jsx`, `inventory:getAll('kitchen')`, recipe/store-stock path.
- The purchase item picker **already groups options into `🍶 Bar / Liquor` and `🥬 Kitchen / Food` optgroups** (`Purchases.jsx:324-329`).
- One purchase form safely handles both — a single bill can mix liquor and kitchen lines; each line posts to the same `store_stock` regardless of class (correct — both are store receipts).
- `inventory_items.category` is the free-text "Stock Category" (Whisky, Beer, General, etc.).

**Minimal change for the client's ask:** a category-first selector (Category → filtered items) and/or a Kitchen/Bar toggle that filters the item list — **UI-only**, no semantics change. Do NOT introduce a parallel classification.

---

## 8. Purchase → Stock Posting Flow

Actual implementation (`purchases:create` + `PurchaseService.confirmPurchase`):

```
Purchases.jsx  handleSave('confirmed')
  └─ requires: supplier, all lines filled, tp_number non-empty   ← UI gate
  ▼
purchases:create  (electron/ipc/purchases.js:72)
  ├─ subtotal = Σ line.total_amount ; tax_amount = Σ(qty·rate·tax%/100) ; total = subtotal
  ├─ BEGIN
  │   ├─ INSERT purchases (status='draft', all header fields)
  │   ├─ INSERT purchase_items × n
  │   └─ if status='confirmed':
  │        PurchaseService.confirmPurchase(id)
  │          ├─ guard: status must be 'draft' (else invalidStateTransition / alreadyCancelled)
  │          ├─ validate every line: qty finite >0; inventory_item_id resolves (NULL → non-stock, skipped)
  │          ├─ for each stock line:
  │          │     StockService.addToStore
  │          │       ├─ UPDATE inventory_items SET store_stock += qty
  │          │       └─ INSERT stock_movements(type='in', ref='purchase', ref_id=purchaseId, purchase_item_id)
  │          └─ UPDATE purchases SET status='confirmed'
  └─ COMMIT  (any failure → ROLLBACK — nothing persists)
  ▼
saveDb()
```

- **Atomicity:** purchase + items + stock + status in one transaction; confirm of an existing draft is its own transaction.
- **Cancel:** `cancelConfirmedPurchase` — confirmed only; pre-validates every original IN movement (not already reversed, sufficient `store_stock`), then `ReversalService.reverseMovement` per movement (creates compensating OUT movement, marks original `is_reversal=1` + `reversal_group_id`), status→`cancelled`. Original movements preserved — append-only reversal accounting.
- **Delete:** drafts only; confirmed/paid/cancelled are immutable history.
- **`current_stock` caveat:** `addToStore` updates `store_stock` only; `current_stock` is a legacy display field maintained elsewhere (logical stock = store+counter is authoritative).
- **No unit conversion:** `quantity` posts verbatim; `qty_cases`, `purchase_unit`, `conversion_qty` are not applied at posting.

---

## 9. TP Number Forensic Audit

| # | Question | Answer (proven from code) |
|---|---|---|
| 1 | Manually entered? | **Yes** — `tp_number` text input; also `manual_tp_no` and per-line `tp_no` |
| 2 | Auto-generated? | **No** — `auto_tp_no` comes *from the imported SCM file*, never generated by the app |
| 3–8 | Sequence / global / per-supplier / per-purchase / per-item / per-FY? | **No sequence exists.** TP is a free-text attribute: one at header, one per line, one manual |
| 9–10 | Header vs line storage? | **Both** — `purchases.tp_number` + `purchase_items.tp_no` |
| 11 | In inventory? | No |
| 12 | In excise reports? | **Yes** — daily register `purchase_details` shows `tp_number`, `tp_date`, `invoice_number`, supplier (excise.js:185-203, 378-383) |
| 13 | Editable after purchase? | **Yes — `purchases:updateTp` has no status guard; mutable even after confirm** |
| 14 | Immutable after confirm? | **No** — see 13. Audit-trail weakness |
| 15 | Duplicates prevented? | **Only in TP-import path** (supplier+tp_number+tp_date match, import.js:136-155). Manual entry has **no** duplicate check |
| 16 | Required for liquor? | Required for **every** confirm — not liquor-conditional |
| 17 | Optional for food? | **No — currently forced on food too** (UI gate) |
| 18 | Affects stock posting? | No — metadata only |
| 19 | Affects excise reporting? | **Yes** — displayed in daily register receipts detail |
| 20 | Affects cancel/reversal? | No — reversal keys on movements, not TP |

**Auto-TP-numbering must not be invented** — TP numbers are government-issued permit numbers from the supplier's SCM document. The correct automation is the existing TP-file import, not a local sequence. **Client decision required** (Section 20).

---

## 10. Bill / Inward Number Audit

| Field | Entry | Sequence | Unique | Required |
|---|---|---|---|---|
| `invoice_number` (Bill No) | Manual | None | No constraint | No (display falls back to `PO-XXXX`) |
| `inward_no` | Manual | None | No constraint | No |
| `invoice_date` / `inward_date` / `received_date` / `tp_date` / `due_date` | Manual dates | — | — | invoice_date defaults today |

The **only** sequence in the app is `bill_sequences` (customer billing `BILL-XXXX`) — unrelated and untouched. Auto inward/bill numbering for purchases does not exist; semantics (scope, reset, FY) would be a **client decision** before any implementation.

---

## 11. Tax Audit

- **Source:** manual `tax_percent` per line (default 0). `tax_profiles` are **not** used — they belong to customer billing.
- **Line math:** `total = qty × rate × (1 + tax%/100)` — tax-inclusive.
- **Header math:** `tax_amount = Σ(qty×rate×tax%/100)` (stored); `total_amount = subtotal = Σ line totals`.
- **Not computed:** `discount_amount`, `tcs_percent`, `extra_charges`, `paid_amount` are stored but excluded from every total — **no Balance field exists**.
- Tax does not affect inventory cost (`cost_per_unit` unchanged by purchase) or reporting (no purchase-tax report).
- Reference's "Tax 25% and TCS+SC 1.10%" block has storage fields but no calculation engine — **do not copy the legacy formula**; the math must be specified by the client.

---

## 12. Liquor Purchase Flow

```
SCM TPDetails.xls ──► tpParser.js (27 cols: auto_tp_no, party, scm codes,
                      size→bottle_size_ml+case_size, qty_cases/bottles,
                      batch, mfg_month, mrp, bulk_liters, abv, transporter…)
   └─ groupIntoPurchases: one purchase per Auto TP No
   ▼
import:previewTP — supplier match (scm_party_code→name), item match (scm_item_code→name)
   ▼
import:commitTP — BEGIN → create supplier if new → INSERT draft purchase
   (tp_number=auto_tp_no, manual_tp_no, received_date, transporter block)
   → INSERT lines (qty=total_bot_qty bottles, rate=MRP fallback, tp_no per line,
     qty_cases, batch_no, mfg_month, mrp) → auto-create inventory_items
     (is_liquor=1, unit='bottles', bottle_size_ml, case_size, mrp, abv, scm_item_code)
   → duplicate guard (supplier+tp+date) → COMMIT
   ▼
Confirm (TP already present) → store_stock += bottles → IN movements
   ▼
Excise daily register: receipts per brand/size with TP/invoice/supplier detail
   ▼
BarStock issue_to_counter → counter_stock → peg billing → excise sales side
```

**Verdict:** the brand/size-oriented liquor workflow is already the primary path — TP import is more complete than the reference screen (batch, MFG, MRP, B.L., ABV, transporter all captured). Manual entry supports the same fields minus size (bottle_size_ml lives on the inventory item, not the line).

## 13. Kitchen Purchase Flow

Manual only: New Purchase → pick `🥬 Kitchen / Food` item → qty/unit/rate/tax → confirm → `store_stock`. Raw-material master data (purchase_unit, consumption_unit, conversion_qty, cost) is populated via `import:commitRawMaterials`. **One form safely serves both Kitchen and Bar** — the model distinguishes by `is_liquor` on the item, not by purchase type. Caveat: no unit conversion at posting (§8).

---

## 14. Automatic Update Audit

| Field/process | Current automation | Source of truth | Auto? | Safe to change? |
|---|---|---|---|---|
| Customer bill no | `bill_sequences` → `BILL-XXXX` | BillService | Yes | **Do not touch** |
| Purchase invoice no | — | manual | No | Client decision |
| Inward no | — | manual | No | Client decision |
| TP no | — | manual / SCM file | No (correctly — govt-issued) | Keep manual/import |
| Line total | `qty×rate×(1+tax%)` | UI | Yes | Safe |
| Purchase total | Σ lines | IPC | Yes | Safe |
| Tax amount | Σ line tax | IPC | Yes (stored) | Safe |
| **Balance** | — | — | **No — doesn't exist** | Needs formula decision |
| store_stock | confirm → += qty | StockService | Yes | Protected — do not alter |
| stock_movements | IN on confirm / reversal on cancel | StockService/ReversalService | Yes | Protected |
| Supplier balance | — | — | No such concept | New feature if wanted |
| Menu sale rate | — | menu_items.price | No link from purchase | Gap |
| Excise register | derived from movements+purchases | excise.js | Yes | Protected — read-only consumer |
| Duplicate TP | import path only | import.js | Partial | Extend to manual? decision |

## 15. Existing Component Reuse

Already used by Purchases.jsx and reusable for the redesign: `Modal` (autofocus, Escape, Tab-trap, `onEnter`), `Input`, `Select`, `Button`, `StatusBadge`, `EmptyState`, `TopBar`, `useToast`, `useT` (i18n), `currency()` from settingsStore. **No dedicated** searchable-select, date-picker, or currency-input components exist — current pickers are plain `<select>`/`<input>`; a searchable item picker would be new (small) UI work. The line grid is hand-rolled divs — restyle, don't rebuild logic.

## 16. Excise / Reporting Dependencies

- **Excise daily register** (`excise.js:185-203`): joins `stock_movements('in','purchase') → purchase_items → purchases → suppliers` to render per-receipt `invoice_number, tp_number, tp_date, quantity, supplier_name`. TP display at excise.js:378-383.
- Monthly statement / FLR-4 / Chatai: aggregate movements only (no TP).
- `reports.js`: **no purchase queries** — purchases don't feed sales reports/dashboards.
- **Downstream deps per field:** TP number → excise daily register; supplier → excise + purchase list; quantity/rate → stock value; `purchase_items.inventory_item_id` → stock posting + excise brand resolution. **Any UI change must keep writing these fields identically.**

## 17. Production Safety Boundaries

UI redesign must not alter: `PurchaseService.confirmPurchase` / `cancelConfirmedPurchase` / `deletePurchase`; `StockService` movement creation; `ReversalService`; the `draft→confirmed→paid / confirmed→cancelled` state machine; `purchases:create` transaction shape; excise queries; `bill_sequences`; billing/KOT/recipe consumption paths. **Safe surface:** `Purchases.jsx` layout/flow + optional new presentational components + (if approved) a `purchases:update` IPC for draft editing and a balance computation — all additive.

## 18. Exact Gaps

1. **Balance math absent** — paid/discount/tcs/extra stored, never computed (P1).
2. **TP forced on kitchen purchases** — should be liquor-conditional per client workflow (P1, one-line UI gate change + confirm modal condition).
3. **No sale-rate field on lines** — reference captures Menu Sale Rate; needs schema column or accepted workaround (P2, client decision).
4. **No category-first item picking** — only flat grouped select (P2, UI-only).
5. **`qty_cases` unused in math** — cases→bottles multiplication not applied (P2, decision: auto-compute quantity?).
6. **`updateTp` unguarded** — TP mutable post-confirm (P0-ish hardening: restrict to draft, or audit-log it).
7. **No draft edit** — only delete+recreate (P2).
8. **Supplier address not echoed in header** (P3).
9. **No auto inward/bill numbering** (client decision — semantics unknown).
10. **No duplicate-TP check on manual entry** (P2).
11. **`purchase_unit→consumption_unit` conversion unused at posting** (P2 decision — affects kitchen).

## 19. Minimal Implementation Plan

**A. UI-only (no backend):** boxed header layout (supplier+address echo, bill/inward no+date, TP block); category→item cascading picker with Kitchen/Bar grouping retained; single-line entry + committed grid restyle; computed footer (Subtotal, Tax, Discount, TCS, Extra, Grand total, Paid, **Balance** — display-only math on stored fields); TP-required gate made conditional on any `is_liquor` line.
**B. Expose existing:** `manual_tp_no`, `received_date`, transporter block, per-line `tp_no/qty_cases/batch/mfg/mrp` — already stored; surface them in the boxed layout.
**C. Wiring needed:** none for core flow.
**D. Backend (only if approved):** guard `updateTp` to drafts (or audit it); optional `purchases:update` for draft editing; optional duplicate-TP check on manual create.
**E. Schema (only if approved):** `purchase_items.sale_rate` if client wants Menu Sale Rate captured per line.
**F. Client decisions:** see §20.

## 20. Client Decisions Required

1. **Balance formula** — exact math for Bill Amount → Balance (which charges add, which deduct, does TCS% apply to subtotal or total?).
2. **TP rule** — confirm: TP mandatory only when a liquor line exists? Is `manual_tp_no` distinct from `tp_number` operationally?
3. **Auto-numbering** — should inward/bill numbers auto-increment? Scope (global/per-supplier/FY) and starting values.
4. **Sale rate** — capture per purchase line (schema add) or keep managing via Menu Items?
5. **Cases** — should Qty auto-compute as `cases × case_size` for liquor?
6. **Kitchen units** — is purchase-unit→consumption-unit conversion needed at posting?
7. **TP immutability** — lock TP after confirm (recommended) or keep editable?

## 21. Test Plan

- Draft→confirm with mixed liquor+kitchen lines → verify `store_stock` deltas + IN movements + excise register receipts.
- Confirm gating: liquor line without TP → blocked; kitchen-only without TP → allowed (post-change).
- Cancel confirmed → reversal movements, stock restored, status cancelled.
- Footer math vs stored fields; edge: empty paid/discount.
- TP import regression: preview→commit→confirm→excise.
- updateTp on confirmed purchase (post-guard) → rejected.
- Persistence: restart app → all values intact.

## 22. Risk Register

| Risk | Level | Mitigation |
|---|---|---|
| UI change accidentally alters posting math | Med | Keep `purchases:create` payload identical; integration test confirm path |
| Balance formula wrong vs client expectation | Med | Client sign-off on formula before build |
| TP conditional-gate lets liquor through without TP | Low | Gate on `is_liquor` of resolved inventory item, not free-text lines |
| updateTp guard breaks existing edit flow | Low | Restrict to draft only; TP-confirm modal already covers drafts |
| qty_cases auto-multiply double-counts stock | Med | Decision required; default keep manual qty |
| current_stock staleness confuses users | Low | Display store/counter (authoritative), not current_stock |

## 23. Final GO / NO-GO

**GO** — for a UI-layer rebuild of the purchase entry screen reusing existing fields and services, gated on the Section-20 client decisions (Balance formula, TP-conditional rule, auto-numbering scope). **No backend, schema, or stock-logic change is required for the core workflow.** The only P0-adjacent hardening is the `updateTp` status guard.

### IMPLEMENTATION READINESS MATRIX

| Requirement | Existing | UI-only | Backend wiring | Backend change | Schema change | Client decision |
|---|---|---|---|---|---|---|
| Boxed dealer header | ✓ fields | ✓ | — | — | — | — |
| Kitchen/Bar selection | ✓ is_liquor optgroups | ✓ | — | — | — | — |
| Multi-line grid | ✓ | ✓ restyle | — | — | — | — |
| TP handling (liquor-only) | ✓ fields | ✓ conditional gate | — | — | — | ✓ confirm rule |
| Auto stock update | ✓ confirm flow | — | — | — | — | — |
| Bill/Inward auto-number | ✗ | — | — | ✓ if wanted | — | ✓ semantics |
| Summary + Balance | partial (stored) | ✓ display math | — | — | — | ✓ formula |
| Menu Sale Rate per line | ✗ | — | — | — | ✓ if wanted | ✓ |
| Cases→qty auto-compute | partial (stored) | ✓ | — | — | — | ✓ |
| TP immutability post-confirm | ✗ | — | — | ✓ guard | — | ✓ recommended |
| Draft edit | ✗ | — | ✓ new IPC | ✓ | — | — |
| Supplier address echo | ✓ stored | ✓ | — | — | — | — |
