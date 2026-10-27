# Load Godown → Purchases Connect — Audit + Implementation Plan

**Status:** audit + plan only — no code written.
**Date:** 2026-10-27 · Client context: Sarovar (56-table rollout)

---

## 1. What "Load Godown" does today

`src/components/stock/StockPullModal.jsx` (`mode='godown'`, opened from the
Bar Stock toolbar's **Load Godown** button — badge shows `belowStoreParCount`):

| Column | Source | Editable |
|---|---|---|
| tick | rows pre-checked only when `need > 0` | yes |
| Brand + category | `dn(i)`, `i.category` | no |
| Size | `bottle_size_ml` | no |
| Store Par | `inventory_items.store_par` | yes — saved via `inventory.update` per row ("Save Par (n)") |
| In Godown | `store_stock` | no |
| Need | `ceil(store_par − store_stock)` | yes (bottle qty) |
| Cases | `ceil(need / case_size||conversion_qty)` | no |

Exports go through the shared `docs.*` pipeline (`buildDoc` → `reportDoc`):
80mm thermal preview, OS print, A4 PDF — paper matches screen.

**Then it dead-ends.** The printed list goes to the phone/pocket, stock is
bought by hand, and the Purchases screen re-enters every line from scratch.
No supplier, no rate, no value estimate, no traceability of "the list said
12 cases, the bill says 10".

## 2. What already exists on the Purchases side

- **`suppliers`** — `id, name, address, gstin, scm_party_code, district`
  (+ phone/email surfaced in the entry form). No supplier↔item mapping table.
- **`purchases:lastRates`** IPC → `{ inventory_item_id → { rate, date, supplier_id } }`.
  *This is the "inbuilt supplier — what they buy from them" primitive already
  in the DB:* every item's last supplier and last rate are derivable for free.
- **`purchases:create`** — atomic insert, always status `draft`.
- **Draft lifecycle** — `purchases:update` (full header+lines rewrite on
  drafts), `purchases:updateStatus` draft→confirmed via
  `PurchaseService.confirmPurchase` → `StockService.addToStore` →
  **`store_stock` += qty + `stock_movements` IN rows**. Confirm already lands
  in the godown — the verify-and-confirm backbone exists.
- **TP import pipeline** (`tpPreview`/`tpCommit`) — staged match → draft(s) →
  review → confirm. Proves multi-draft creation + line matching already work.
- **`excise_exempt`** flag — direct purchases that move stock but stay out of
  the excise register.
- **Purchase History** — view, edit-draft deep-link (`/purchases` with
  `state.editId`), status actions.

## 3. Gaps the connect must close

1. **No supplier on the godown list** — nothing groups the order by vendor.
2. **No rate/value estimate** — the list shows bottles, not money.
3. **No order entity** — purchases go straight draft→confirmed; there is no
   "ordered but not yet received" state to hang the workflow on.
4. **No link back** — when the TP/delivery arrives, nothing compares
   "ordered vs received".
5. `store_par` save is one IPC per dirty row — fine at 50 rows, but a batch
   channel would be cleaner for the new flow.

## 4. Proposed design — "Indent → Supplier split → Receive"

Keep it inside entities that already exist; add one small column set, not a
new subsystem.

### 4.1 Godown modal upgrade (`StockPullModal`, godown mode)

- New columns: **Last rate** (`lastRates`), **Est. value** (`need × rate`),
  **Supplier** — inferred per row: `inventory_items.preferred_supplier_id`
  if set, else `lastRates[id].supplier_id`, else `— assign —`.
- New actions beside the print buttons:
  - **"Send to Purchases"** — splits `sel` by resolved supplier → creates one
    **draft purchase per supplier** (qty = need in bottles, rate = last rate,
    unit `btl`, `notes = 'Godown indent <date>'`), then navigates to
    `/purchases` / Purchase History showing the created drafts.
  - **"Supplier order sheet"** print/PDF — same doc but one page **per
    supplier** with supplier name/phone header + rate + amount columns
    (a real PO to hand the vendor or read over the phone).
- Case-aware qty: keep Need in bottles (matches par semantics) but add a
  per-row **"round up to case"** toggle — buyers think in cases.

### 4.2 Supplier pinning

- `inventory_items.preferred_supplier_id INTEGER NULL` (migration) + a
  Supplier picker in Bar Stock add/edit + bulk "assign supplier" in the
  godown modal (per row dropdown = "inbuilt supplier, remembers what they
  buy from them").
- Inference order on the list: preferred pin → last purchase supplier →
  unassigned bucket (operator picks or leaves draft unsuppliered).

### 4.3 Receive & verify (the "verify and confirm → godown stock" loop)

Existing draft flow already does the heavy lifting — receiving =

1. Draft purchase(s) sit in Purchase History tagged `indent` (use `notes` or
   a `source='godown'` marker column).
2. Delivery/TP arrives → operator opens the draft → quantities edited to
   *actual received* (the draft's line edit UI already exists).
3. Optional reconcile view: ordered vs received delta column (need vs edited
   qty) — catches short-shipped vendor before confirm.
4. **Confirm** → existing `PurchaseService.confirmPurchase` adds to
   `store_stock` atomically. Godown list instantly reflects it next open.
5. If a paper TP also exists → TP import stays the alternative path; add a
   soft "draft indent already exists for this supplier today" warning inside
   `tpPreview` to stop double-entering.

### 4.4 Production-hardening checklist

- Atomic per-supplier draft creation (one transaction; partial supplier
  split must not half-create).
- Rate drift: last rate is an estimate — draft lines stay editable; never
  auto-confirm (confirm stays a human action — matches current design).
- `scm_item_code` auto-fills draft lines from the item — TP match later
  reconciles codes, not names.
- Idempotency: creating twice from the same open modal must not double-draft
  (disable while busy + mark modal rows "ordered" until reload).
- Roles: create-indent needs `purchases` permission; confirm already gated.
- Non-TP/direct buying stays `excise_exempt`-capable; TP-linked drafts go
  through normal excise receipts.

## 5. Nice-to-haves (phase 2, don't build yet)

- Velocity-based suggested par (`avg daily movement × lead days`).
- WhatsApp text export per supplier sheet (plain-text copy, zero deps).
- Standing-order schedules per supplier (weekly liquor run).

## 6. Suggested build order

1. `preferred_supplier_id` migration + supplier column on godown list (inference via `lastRates`).
2. "Send to Purchases" → per-supplier draft creation + navigation.
3. Per-supplier order sheet (PDF/A4 + 80mm).
4. Received-vs-ordered delta in draft edit + TP-duplicate warning.
5. Bar Stock supplier picker + bulk assign.

Steps 1–3 alone deliver the user's ask end-to-end: list → supplier orders →
drafts → verify → confirm → godown stock updated.
