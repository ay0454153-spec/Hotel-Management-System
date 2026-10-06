# INTER-HOTEL STOCK TRANSFER — PLAN v2 (not coded yet)

Goal: transfer liquor stock from HOTEL DEEPALI to the client's OTHER
hotel(s). It is effectively an **internal sale order** — priced line
items, a receiver, a challan/invoice — not just a stock-out. Receiving
side stays manual for now (other hotel is offline, own DB).

## Locked decisions (from client)

- **NTP pool only** — TP/excise-tagged stock never moves via transfer.
  Even when NTP balance is insufficient the transfer still goes
  through → **NTP pool may go negative** (operator's job to cover).
- **Priced like a sale** — every line has a rate (editable), amount =
  qty × rate, transfer has a monetary total.
- **Receiver is a managed entity** — "add receiver" option, not free
  text.
- **Report required** — transfer register with monetary columns.

## What already exists (audited)

- `stock_movements` — `reason`/`reference_type`/`reference_id`/`notes`
  free + full reversal infra (`is_reversal`, `related_movement_id`,
  `reversal_group_id`).
- **Pool replay** (`ExciseReportService.getStockPools`): maintains a
  per-item exempt(NTP) balance. Key rule at ~line 301 —
  `rsn === ALT_REASON` ('sale_ntp') takes the WHOLE qty from the exempt
  pool regardless of balance → negative allowed. Default `out` takes
  `min(pool, qty)` = would leak into TP. So `transfer_out` must join
  the ALT_REASON exemption set for NTP-only + negative.
- **Hidden mode** (`hide_non_tp` setting): `NTP_REASON_REDACT` in
  `electron/ipc/inventory.js` hides pool reasons from history —
  `transfer_out` gets added there too (shows as plain stock-out).
- `inventory:setStockBulk` + `inventory:adjust` write movement +
  stock atomically; multi-client model = new hotel is its own DB.
- Item History in BarStock renders all movements → transfers appear
  automatically.
- `docExport.js` for A4 export/print; Reports.jsx register pattern.

## Design

### A. Schema (migration v51 — 3 new tables, no rebuilds)

```sql
CREATE TABLE transfer_receivers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,              -- "Hotel XYZ, City"
  license_no TEXT,                 -- their excise licence (optional)
  address TEXT, phone TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT
);
CREATE TABLE stock_transfers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  transfer_no TEXT UNIQUE NOT NULL,      -- TRF-0001 sequential
  receiver_id INTEGER REFERENCES transfer_receivers(id),
  transfer_date TEXT NOT NULL,
  permit_no TEXT, vehicle_no TEXT,
  status TEXT NOT NULL DEFAULT 'confirmed'
    CHECK(status IN ('draft','confirmed','cancelled')),
  total_qty REAL NOT NULL DEFAULT 0,
  total_amount REAL NOT NULL DEFAULT 0,
  notes TEXT, created_by INTEGER,
  created_at TEXT, cancelled_at TEXT
);
CREATE TABLE stock_transfer_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  transfer_id INTEGER REFERENCES stock_transfers(id) ON DELETE CASCADE,
  inventory_item_id INTEGER NOT NULL,
  qty REAL NOT NULL,             -- bottles (partial allowed)
  rate REAL NOT NULL DEFAULT 0,  -- transfer/sale price per unit
  amount REAL NOT NULL DEFAULT 0,
  scm_item_code TEXT             -- snapshot for challan
);
```

**Movements**: one row per item —
`movement_type='out'`, `reason='transfer_out'`,
`reference_type='transfer'`, `reference_id=transfer.id`,
`notes='To <receiver> · TRF-0001'`.

**Pool wiring** (2 tiny edits):
- `ExciseReportService`: `rsn === ALT_REASON || rsn === 'transfer_out'`
  → whole qty from NTP pool, negative OK.
- `inventory.js`: add `'transfer_out'` to `NTP_REASON_REDACT`.

### B. BarStock — "Transfer Out" drawer

- Receivers: dropdown from `transfer_receivers` + **+ New receiver**
  inline form (name/lic/addr/phone → save → select).
- Lines: item picker (liquor only, sub-brand level — parent shells
  excluded), qty, **rate** default = `mrp` else `sale_price` else
  `cost_per_unit`, editable; live line amount + header total.
- No stock check (negative allowed).
- Save: header + items + movements + `current_stock` decrement — one
  transaction.
- **Print Challan** (A4 docExport): both hotel names/licences, TRF no,
  permit no, line items w/ SCM codes, rate/amount, total, signature
  block.
- Cancel: status='cancelled' + reversal movements (`is_reversal`,
  `related_movement_id`, `reversal_group_id` — same pattern as
  purchase cancel).
- History label map: `transfer_out` → "Transfer to <receiver>".

### C. Reports — "Stock Transfers" section (Reports.jsx)

- Register: [TRF no · date · receiver · permit · lines · total qty ·
  **total amount** · status], expandable line items.
- **Per-receiver summary**: total bottles + ₹ transferred per hotel.
- Filters: date range, receiver. CSV/PDF export via docExport.

### D. Receiving side (manual, phase 1)

On the other hotel's DB: **Stock In** with `reason='transfer_in'`,
notes `From HOTEL DEEPALI · TRF-0001`. SCM codes + rates come off the
printed challan. Phase 2 later: JSON export/import auto-entry.

### E. IPC surface

`receivers:list/add`, `transfers:create/list/detail/cancel`,
`transfers:report(dateRange, receiverId)` → reuses getMovements
labeling.

## Open questions left

1. **Rate default**: MRP, cost, or last purchase rate? (default MRP)
2. **Payment tracking**: does a confirmed transfer create a receivable
   (khata-style) against the receiver, or just record the amount?
   (default: record only — no receivable in P1)
3. **Permit no**: mandatory before save or optional?
4. **Challan**: A4 only, or also 80mm thermal?
5. **Receiver license no**: required field (inter-license transfer) or
   optional?

## Phases

- P1: v51 tables + IPC + drawer + history label + register + challan +
  pool-replay one-liner.
- P2: JSON export/import for receiving side; optional receivable/payment
  tracking if client wants settlement between hotels.
