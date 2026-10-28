# Godown → PO → Receive → Stock — End-to-End Audit

Date: 28 Oct 2026 · Client DB: `clients\sarovar` (schema v74) · Status: **AUDIT ONLY — nothing fixed yet**
Evidence script (read-only): `scripts/_audit_godown_po.js`

## 1. Target flow (what the owner wants)

```
Load Godown ─► pick supplier ─► brands auto-listed with MRP + need ─► type qty/rate (keyboard)
   ─► Generate PO (draft)  ─► goods arrive ─► open PO, tick/edit what actually came
   ─► Confirm  ─► store (godown) stock auto-updated, TP vs NTP kept separate
```

## 2. Why the screen shows "0 selected · 0 btl" (root cause = data, not code)

| Field (320 liquor SKUs) | Filled | Effect today |
|---|---|---|
| `store_par` | **0** | Need = par − stock = **0 for every row** → nothing pre-ticked, totals 0 |
| `case_size` / `conversion_qty` | **0 / 0** | Cases column always "—", "Whole cases" toggle does nothing |
| `cost_per_unit` | **0** | — |
| last purchase rate (confirmed purchases) | **0 items** | Rate column always 0 → est ₹0 |
| `mrp` | 216 | MRP shows on 216 rows only |
| `preferred_supplier_id` | 318 | Supplier cards work (only 2 Cd Thumpsup unassigned) |
| purchases | 1 draft, 0 confirmed | No rate history exists yet |

The wizard logic is fine; it has nothing to compute from.

## 3. What the 3 client files actually contain

### `inventory 01-11-23 to 28-12-24.xls` (406 rows)
Cols: item · Party Name · qty over 422 days · per-day · **30-day / 20-day / 15-day inventory** · mrp.
- **This is the par source.** 328 rows match DB items by exact name; **249 have usage but `store_par` unset.**
- Example: `B7 180` = 45.6 btl / 30 days → par ≈ 46.
- `mrp` column filled on only 32 rows → not a useful MRP source.
- Party Name already imported (that's where the 318 supplier pins came from).

### `IMFL MRP.xlsx` / `BEER MRP.xlsx` (excise stock statement, 25/10/2026)
Long sheet `stockbrnd`: Brand · Unit(ml) · Amount · heading `[A] Closing Stock | [B] Excise Rate | [C] Stock Value`.
- `[B] Excise Rate` = per-bottle rate per brand+size → **this is the MRP list** (e.g. 100 Piper 750 = 2800).
- IMFL: 210 brand+size pairs; BEER: 17.
- Matched to DB with a rough matcher: IMFL 88, BEER 4. **Names differ** (`100 PIPER` in the file vs `100 Pipers …` in the DB), so a proper matcher or alias step is needed.
- Of the matched rows: 14 have no DB MRP; 5 differ (e.g. `Rs Barrel 375` db 685 / file 520). Some of these may be wrong matches, so check them before overwriting.
- `[A] Closing Stock` also gives a physical count as of 25/10. This could be used to verify or seed godown stock (out of scope, flagged).

### Not in any file
- **Purchase rate (cost)** — no file has it. Rate stays blank until it is typed once or the first PO is confirmed (lastRates then remembers it).
- **Case size** — no file has it. The industry defaults below need your confirmation.

## 4. Code audit: the current path, file by file

| Step | Code | Status |
|---|---|---|
| Wizard steps 1–3 | `src/components/stock/StockPullModal.jsx` | Works. Bounce bug fixed (seed-once ref). |
| Draft create | `purchases:create` (`electron/ipc/purchases.js`) | Forces `status='draft'`; stores tp_number/tp_date/excise_exempt/rates. OK |
| PO number | `invoice_number` blank → history shows `PO-0001` (id fallback) | OK as PO no |
| Review / edit draft | PurchaseHistory "Review" → `/purchases` workstation `loadForEdit` → `purchases:update` (`PurchaseService.updateDraft`) | Full qty/rate edit. **Overwrites ordered qty**, so no ordered-vs-received trail |
| Confirm | `purchases:updateStatus('confirmed')` → `PurchaseService.confirmPurchase` → `StockService.addToStore` (store_stock + `in` movement reason `purchase`) | Atomic, correct |
| TP vs NTP | `ExciseReportService.loadMovements`: purchase receipt is exempt iff `purchases.excise_exempt=1` | Correct separation. `updateTp` on a bill flips it to TP |
| Cancel | `cancelConfirmedPurchase` → reversal movements | OK |

## 5. Gaps vs the owner's flow (ranked)

- **P0 Data, par**: import `store_par` from the ledger (`inventory 30 days`, rounded up; option for 15/20 days). Without it the godown list is always 0.
- **P0 Data, MRP**: import `[B] Excise Rate` into `inventory_items.mrp` through a reviewed brand+size match (preview → apply). Leave mismatches for manual pick.
- **P0 Data, case size**: set defaults by size, after you confirm: 750ml→12, 375→24, 180→48, 90→96, 1L→9, 2L→6; beer 650→12, 500→24, 330→24, 275 breezer→24.
- **P1 Remove the checkboxes** (your ask): a row goes on the PO when Need > 0, so typing 0 removes it. This also removes the click-to-toggle on the brand name. Rows with Need > 0 are highlighted, and the footer counts them.
- **P1 TP guard on confirm**: a draft with **no TP number and not marked exempt** currently confirms as TP stock with a blank TP, so it enters the excise register with no TP trail. Confirm should require either a TP number or the "No TP" tick (PurchaseHistory `askConfirm` path has no guard).
- **P1 Receive against the PO**: add a "Receive" view on the draft with Ordered (read-only) · Received (editable, defaults to ordered) · Δ columns. Confirm posts the Received quantity. Keep the ordered quantity on the line (new nullable `purchase_items.ordered_qty`, migration numbered above the highest live stamp). Today Edit just overwrites it.
- **P2 Rate fallback**: until a purchase exists, show MRP as a grey hint in the Rate cell (not the value — cost ≠ MRP). The operator types the real rate once; after the first confirm, lastRates fills it.
- **P2 PO print**: the step-3 summary should print as a proper PO (supplier, PO no, date, lines, totals) for the delivery person. The current print is the "Godown Purchase List".
- **P2 Keyboard**: after the checkboxes go, Space has no job. Enter/↑↓ flow stays, and Ctrl+Enter = Next / Create PO.

## 6. Proposed implementation order (after you approve)

1. Import script with preview (par from ledger, MRP from the MRP files, case-size defaults). Back up the DB first and kill the app first (sql.js overwrite gotcha).
2. StockPullModal: remove checkboxes, Need>0 inclusion, MRP hint in Rate, Ctrl+Enter, rename "Create draft" → "Generate PO".
3. TP-or-exempt guard on confirm (PurchaseHistory + workstation).
4. Receive-against-PO view + `ordered_qty` migration.
5. PO print doc.

## 7. Owner decisions (28 Oct, binding — supersede §5/§6 where they conflict)

1. **No par.** Remove `store_par`/Need-from-par from Load Godown entirely. Ledger xls NOT imported.
2. **No fixed ordering day** — client orders any time.
3. **Suggested qty = bottles sold since the last confirmed purchase of that brand** (falls back to all-time sales window if never purchased; 0 if nothing sold). Operator overtypes; 0 = not on PO. No checkboxes.
4. `[B] Excise Rate` **= MRP only** → fills `inventory_items.mrp`. Nothing else from the MRP files (no bills, no stock).
5. **Case sizes confirmed**: 750→12, 375→24, 180→48, 90→96, 1L→9, 2L→6; beer 650→12, 500/330/275→24.
6. `[A] Closing Stock` **not used** — godown stock untouched.

Revised order: (1) MRP + case-size import with preview & backup → (2) StockPullModal: drop par + checkboxes, "Sold since last buy" suggested qty, MRP hint, Generate PO → (3) TP-or-exempt confirm guard → (4) Receive-against-PO (ordered vs received) → (5) PO print.
