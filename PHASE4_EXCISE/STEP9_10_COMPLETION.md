# STEP 9 + STEP 10 — Completion Report

Branch: `client-upgrade`. Verified: `npx vitest run` → 190 passed / 10 failed
(10 = pre-existing expected failures on V1 fixture data, unchanged baseline).

## STEP 9 — Excise Reports

### Schema (migration 20, `database/db.js`)
- `inventory_items`: `excise_class`, `origin`
- `stock_movements`: `reason` (sale/purchase/breakage/uttage/correction)
- `database/schema.js` updated to match (fresh DBs = migrated DBs).

### Backend (`electron/ipc/excise.js`)
- FL-3A sales-by-size fixed: reads `bill_items` joined to paid `bills`
  (was `bar_orders`, never populated — audit R1).
- FL-3A header: `excise_address` in report meta + "REPORT Of" line.
- FL-3A: Bulk Liters column (sold ml / 1000) per row, section totals, grand total.
- New data functions: `getChatai` (date-wise bulk liters of fermented liquor),
  `getFLR4` (monthly bulk-liters matrix: excise class × origin, incl.
  breakage/uttage row from `stock_movements.reason`).
- New A4 PDF builders for Chatai + FLR-4.
- IPC: `excise:getChatai`, `excise:getFLR4`, `excise:exportChataiPDF`,
  `excise:exportFLR4PDF`.

### Other backend
- `electron/ipc/inventory.js`: `add`/`update` persist `excise_class`/`origin`;
  `adjust` persists `reason` on the movement.
- `services/stock/StockService.js`: `_insertMovement` accepts `reason`;
  detects the column once via PRAGMA and omits it on pre-migration-20 DBs
  (keeps test fixtures working).
- `electron/preload.js`: new handlers exposed to renderer.

### UI
- `src/screens/ExciseRegister.jsx`: 4 tabs (FL-3A Daily, Monthly, FL-3 Chatai,
  FLR-4); date-range selector for Chatai, month/year for FLR-4; per-tab PDF
  export; CSV only on daily/monthly; `peg_size_ml` display fix.
- `src/screens/BarStock.jsx`: Excise Class + Origin selects on item form;
  Reason select (breakage/uttage/correction) on stock-out/adjustment.

## STEP 10 — TP / Purchase Expansion

### Schema (migration 21, `database/db.js` + `schema.js`)
- `inventory_items`: `case_size`, `mrp`, `abv_percent`, `scm_item_code`
- `suppliers`: `scm_party_code`, `district`
- `purchases`: `manual_tp_no`, `received_date`, `inward_no`, `inward_date`,
  `paid_amount`, `discount_amount`, `tcs_percent`, `extra_charges`,
  `transporter_name`, `transporter_address`, `transporter_route`,
  `vehicle_no`, `driver_name`, `driver_mobile`, `driver_license`,
  `transporter_city`
- `purchase_items`: `tp_no`, `qty_cases`, `batch_no`, `mfg_month`, `mrp`

### Backend (`electron/ipc/purchases.js`)
- `addSupplier` persists `scm_party_code`/`district`.
- `create` persists all new header fields + per-line TP detail.

### UI (`src/screens/Purchases.jsx`)
- "TP / Inward Details" section (manual TP, received date, inward no/date,
  paid, discount, TCS %, extra charges).
- Collapsible "Transporter Details" block (8 fields).
- Per-line optional TP row (line TP no, cases, batch, mfg month, MRP).
- Supplier modal: SCM Party Code + District.
- View modal shows manual TP / inward / transporter when present.

## Incidental fixes
- `database/schema.js`: removed duplicated file tail corrupted by a
  disk-full write (C: hit 0 bytes free mid-session).

## Still open (audit)
- TPDetails.xls import (#17), permit-holder/A/c-head entities (#20),
  multi-tax purchase math (R12 — needs client rules), POS parity items.
