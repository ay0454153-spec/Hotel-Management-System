# TP_PURCHASE_STOCK_END_TO_END_AUDIT.md

**HOTELBARDOST — TP CSV → PURCHASE → STOCK END-TO-END WORKFLOW**
**READ-ONLY FORENSIC + UI/UX + FUNCTIONALITY AUDIT**
Date: 2026-09-19 · NO CODE / NO DB / NO SCHEMA / NO MIGRATION / NO UI CHANGES were made.
Evidence base: source inspection of `electron/ipc/import.js`, `electron/ipc/purchases.js`, `electron/ipc/inventory.js`, `electron/ipc/excise.js`, `electron/utils/tpParser.js`, `electron/preload.js`, `services/commercial/PurchaseService.js`, `services/commercial/ReversalService.js`, `services/stock/StockService.js`, `database/schema.js`, `database/db.js` (migrations), `database/phase5_purchase_migrations.js`, `database/phase8_excise_exempt_migrations.js`, `src/screens/Purchases.jsx`, `src/screens/Import.jsx`, `src/screens/BarStock.jsx`, `src/components/purchases/*`, `tests/phase5.purchase.test.js`, live schema dump of `resources/seed/samindra.db`, and public vendor documentation (Toast, Square, Lightspeed, GoFrugal, Petpooja).

---

## 1. Executive Summary

HotelBarDost already has a **working, offline, atomic TP → draft-purchase → confirm → store-stock pipeline**. The spine is correct:

- TP file parses into normalized rows grouped by Auto TP No (`tpParser.js`).
- Preview is **read-only** — nothing is written until commit (`import:previewTP`).
- Commit is **transactional** — suppliers, inventory items, draft purchases and purchase lines are created in one `BEGIN…COMMIT` with duplicate detection (`import:commitTP`).
- Stock is **never touched by import** — drafts must be confirmed, and confirmation routes through `PurchaseService.confirmPurchase → StockService.addToStore`, producing exactly one `in` movement per linked line (`purchases:updateStatus`).
- Cancellation is a **reversal ledger**, not a delete — original movements stay, reversal rows carry `is_reversal`/`related_movement_id`/`reversal_group_id`.
- The whole flow is offline (sql.js + local file parse) and covered by `tests/phase5.purchase.test.js` (atomicity, rollback, double-confirm, reversal, invalid qty).

The gaps are in the **reconciliation layer**, not the spine: the preview is thin (matched/new only), matching is exact-match only, there is no stock-impact or value preview, no fix-pending workflow (unmatched rows auto-create silently), no duplicate warning until after commit, no last-purchase/price-variance display, and no partial receiving. One latent data issue exists: `current_stock` is a legacy denormalized column that `StockService` never updates, while `BarStock`/`KitchenStock` badges and the excise register still read it — it drifts after every V2 purchase/billing stock event.

**Verdict: YELLOW** — architecture is reusable and safe; the workflow gaps are real but implementable on the existing spine without redesign.

---

## 2. Current TP CSV Flow (as-built, traced)

```
Purchases.jsx "Import TP" button
  → window.api.importData.pickFile('tp')            [preload.js:194 → import:pickFile]
      dialog filters: .xls .xlsx .html .htm        [import.js:64-75]
  → window.api.importData.previewTP(filePath)       [import:previewTP, import.js:78-108]
      parseTpFile(filePath)                        [tpParser.js:90-97]
        reads file as utf8, requires <table> — the client "TPDetails" file is
        an HTML table saved with a .xls extension (malformed: unclosed <tr>)
      parseTpHtml(html)                            [tpParser.js:52-88]
        extracts Licensee header + every <td>; first 27 cells after the
        "TP Details" title are the header; data chunked into 27-col rows
        TP_COLUMNS (27): received_date, auto_tp_no, manual_tp_no, tp_date,
        district, scm_party_code, party_name, sr_no, scm_item_code,
        item_name, size, qty_cases, qty_bottles, batch_no, mfg_month, mrp,
        bulk_liters, abv_percent, total_bot_qty, transporter_name,
        transporter_address, transporter_route, vehicle_no, driver_name,
        driver_mobile, driver_license, driver_city
        enrichment: parseSize("200 ML (24)") → bottle_size_ml + case_size;
        parseDate("04-Jul-2026") → ISO
      groupIntoPurchases(parsed)                   [tpParser.js:100-143]
        groups rows by auto_tp_no → one purchase per TP; header fields
        (party, district, transporter block) taken from first row of group;
        line.quantity = total_bot_qty ?? qty_bottles ?? 0
      matching (read-only):
        matchSupplier: scm_party_code → suppliers.scm_party_code,
                       else lower(party_name) → suppliers.name   [import.js:26-36]
        matchInventoryByCodeOrName: scm_item_code → inventory_items.scm_item_code,
                       else lower(item_name) → inventory_items.name [import.js:38-48]
      returns { licensee, purchases[], total_purchases, total_lines,
                unmatched_lines, unmatched_suppliers }  — NO DB WRITES
  → Preview modal (Purchases.jsx:485-545)
      licensee line; one card per TP: auto_tp_no, party_name + match badge
      (✓ scm_party_code | ✓ name | "new supplier"); lines table:
      Item | Size | Qty | Batch | MRP | B.L. | Match (✓ name/code | "new")
      footer: "N new supplier(s)", "M new product(s)",
      [Create X Draft Purchase(s)]
  → window.api.importData.commitTP(payload)         [import:commitTP, import.js:113-209]
      payload built in UI: create_supplier = !supplier_match,
      lines[].create_new = !match                    [Purchases.jsx:72-78]
      BEGIN
        per purchase:
          supplier: use match.id, else INSERT suppliers(name, scm_party_code,
            district) when create_supplier
          DUPLICATE CHECK:
            tp present → purchases WHERE tp_number=? AND tp_date=? AND
                         supplier_id IS ?
            no tp     → supplier_id IS ? AND tp_date=? AND total_amount=? AND
                         notes LIKE 'TP import%'
            hit → record in duplicates[], skip purchase (no draft created)
          INSERT purchases(status='draft', notes='TP import <tp>',
            tp_number=auto_tp_no, invoice_number=auto_tp_no,
            tp_date, invoice_date=tp_date, received_date, manual_tp_no,
            transporter_* ×8, subtotal=tax=0, total=Σ qty·(rate||mrp))
          per line:
            item: use match.id, else INSERT inventory_items
              (name, category='Liquor', unit='bottles', is_liquor=1,
               bottle_size_ml, case_size, mrp, abv_percent, scm_item_code)
            INSERT purchase_items(qty, unit='bottles',
              rate = l.rate || l.mrp || 0, tax_percent=0,
              total = qty·rate, tp_no, qty_cases, batch_no, mfg_month, mrp)
      COMMIT → saveDb()
      returns { created[], duplicates[] }
  → UI: toast "Imported N draft purchase(s)"; duplicates modal lists each
      skipped TP with existing purchase id + status + "View Existing"
      [Purchases.jsx:548-568]
  → Drafts appear in the purchase list; user confirms each individually
      → purchases:updateStatus(id,'confirmed') → PurchaseService.confirmPurchase
      → per linked line: StockService.addToStore → store_stock += qty +
        stock_movements('in', reference_type='purchase', reference_id=purchase,
        purchase_item_id) → status='confirmed'
```

**What the file actually is:** a Maharashtra excise "TPDetails" HTML export (liquor transport pass). It is **liquor-only by nature** — every unmatched line is created as `is_liquor=1`, `category='Liquor'`, `unit='bottles'`. Kitchen/raw-material purchasing has no import path at all (manual entry only).

---

## 3. Current Purchase Flow

Two entry paths converge on the same backend:

**Manual** — `Purchases.jsx` New Purchase modal → `purchases:create` (`purchases.js:77-198`):
- `BEGIN` → INSERT purchases (always `status='draft'` regardless of requested status) → INSERT purchase_items → if `status==='confirmed'` requested, `PurchaseService.confirmPurchase(purchaseId)` runs **inside the same transaction** → `COMMIT`. So "Confirm & Update Stock" is atomic: purchase + items + stock + status, or nothing.
- `status='paid'` requested at create → purchase stays draft-confirmed? No — it writes draft then flips to `paid` directly (V1 compat path, `purchases.js:182-185`). Note: this bypasses stock entirely — a `paid`-at-create purchase records no stock. (Edge case; UI only offers draft/confirmed.)

**Status transitions** — `purchases:updateStatus` (`purchases.js:200-229`):
- `draft → confirmed`: `PurchaseService.confirmPurchase` — validates every line (qty finite > 0; `inventory_item_id` resolves or is NULL non-stock line), then `addToStore` per stock line, then status flip. All-or-nothing.
- `confirmed → cancelled`: `PurchaseService.cancelConfirmedPurchase` — pre-validates every original `in` movement (not already reversed; sufficient `store_stock` to reverse), then `ReversalService.reverseMovement` per movement, then status flip.
- `confirmed → paid`: flag update only, no stock effect.
- `draft → delete`: `purchases:delete` → `deletePurchase` — hard delete allowed **only** for drafts; confirmed/paid/cancelled are preserved for accounting history.
- `purchases:updateTp`: sets tp_number/tp_date; supplying a real TP on an `excise_exempt` purchase clears the flag so the receipt enters the register on its original date.

**Statuses that exist:** `draft`, `confirmed`, `paid`, `cancelled` (CHECK constraint, schema.js:246). No `ordered`, `partially_received`, `received` — see §16.

---

## 4. Current Stock Flow

`StockService` (`services/stock/StockService.js`) is the single V2 authority. Two real ledgers on `inventory_items`:

- **`store_stock`** — godown/back-stock. `addToStore` (purchase confirm), `consumeFromStore`, `issueToCounter` (store→counter), `returnToStore` (counter→store), `adjustStock`.
- **`counter_stock`** — bar counter. `consumeFromCounter` is the billing consumption path (liquor pegs + recipe items at `billing:generateBill` via `StockConsumptionService`).
- `stock_movements` — append-only ledger: `in | out | adjustment | issue_to_counter | return_to_store`, with `reference_type/reference_id`, `purchase_item_id`, `order_item_id`, `bill_item_id`, `reason`, and reversal columns (`is_reversal`, `related_movement_id`, `reversal_group_id`).
- `getLogicalStock = store_stock + counter_stock` — the authoritative on-hand.
- Nested-transaction aware (`db._inTx`) so service calls compose inside IPC-level `BEGIN…COMMIT`.

**Purchase stock-IN:** `confirmPurchase` → `addToStore` per linked line → `store_stock += qty` + one `in` movement. **Counter stock is never touched by purchases** — store→counter is a separate manual act (`inventory:issueToCounter` from BarStock, writes its own `issue_to_counter` movement).

**`current_stock` — legacy drift (finding):** `current_stock` is a denormalized total maintained only by the legacy `inventory:add/update/addMovement` IPC paths. `StockService` never writes it (phase5 test E asserts this deliberately: "does not touch current_stock even when it mismatches"). But `BarStock`/`KitchenStock` health badges, totals and low-stock filters read `current_stock`, and the excise register computes opening from `brand.current_stock ± later movements` (`excise.js:189-201`). After every V2 purchase confirm or billing consumption, `current_stock` is stale by the moved quantity. Logical stock (store+counter) is correct; the display column drifts. This is a pre-existing architectural debt, not introduced by TP import — but any stock-preview feature must read store/counter, never `current_stock`.

---

## 5. Current Supplier Flow

- `suppliers` columns (live DB): `id, name, phone, email, address, gstin, created_at, scm_party_code, district`.
- `purchases:getSuppliers` (list), `purchases:addSupplier` (name/phone/email/address/gstin/scm_party_code/district). No edit, no deactivate, no purchase-history view, no merge.
- TP import creates suppliers inline when unmatched (`name + scm_party_code + district` only — phone/email/address/gstin not in the TP file).
- Matching: `scm_party_code` exact → `lower(name)` exact. No fuzzy, no alias table, no "same supplier different spelling" handling — a spelling variant silently creates a second supplier.
- **Seed DB ships with 0 suppliers** — the client's first TP import will create every supplier via the auto-create path.

---

## 6. Current TP Data Flow

- Header TP fields on `purchases`: `tp_number`, `tp_date`, `manual_tp_no`, `received_date`, `inward_no`, `inward_date` + transporter block (8 cols) — all populated by import; `invoice_number` is set to `auto_tp_no` (the TP doubles as the invoice ref — the file carries no separate invoice number).
- Line TP fields on `purchase_items`: `tp_no`, `qty_cases`, `batch_no`, `mfg_month`, `mrp` — all populated.
- Item SCM fields on `inventory_items`: `scm_item_code`, `bottle_size_ml`, `case_size`, `mrp`, `abv_percent` — populated on auto-create; **not** refreshed on re-match (a matched item keeps its existing values even if the file's MRP/size changed — no change detection).
- Excise register (`excise.js`) derives receipts from `stock_movements` (`in` on date) and joins `purchase_items`/`purchases` for TP detail display; `excise_exempt` purchases are filtered out of on-date buckets but kept in after-date buckets so closing still matches physical stock.

---

## 7. Current Purchase Screen Audit (`Purchases.jsx` + `components/purchases/*`)

**Header (`PurchaseHeader.jsx`):** supplier select + inline "+ New" (opens supplier modal), read-only supplier address echo, Bill No, Inward No, Bill/Inward/TP dates, TP Number (amber emphasis when liquor lines present or bar composer active; disabled when `excise_exempt`), Manual TP No, Received Date, "Direct purchase — no TP" checkbox. Transporter block: collapsible `<details>`, 8 optional fields. **Missing:** payment status field (paid_amount exists in Summary but no status semantics), due_date input (column exists, no UI), notes input (column exists, no UI), tax profile selection (per-line tax% only).

**Item entry (`PurchaseStockEntry.jsx`):** Type segmented control (BAR/LIQUOR ↔ KITCHEN → `is_liquor` filter) → Category dropdown (derived from items) → Item dropdown (name + bottle size) or "Custom item (no stock link)" free-text → Size echo → qty/unit/rate/tax% → liquor meta row (Line TP, Cases, Batch, Mfg Month, MRP) → live line total → ADD ITEM (or Enter in any input). **Missing:** text search / typeahead on item (dropdown-only — 517 items is heavy), barcode scan, SKU/`scm_item_code` search, supplier-item-code, current-stock display, last-purchase-rate display, unit conversion (purchase_unit/consumption_unit exist on the item but are not used — qty is stored raw in `unit` text), sale-rate field, expiry field.

**Grid (`PurchaseItemsGrid.jsx`):** committed lines with edit (re-loads composer, removes line) + remove via `IconButton`. **Missing:** inline editing, row status/mismatch indicators, duplicate-line warning, sticky header (short lists so minor), keyboard row nav.

**Summary (`PurchaseSummary.jsx`):** Bill Amount = Σ line totals (tax-inclusive), Tax (incl.) = Σ qty·rate·tax%, Discount, TCS%, Extra Charges, Paid — all stored header fields. **Missing:** grand-total-vs-invoice reconciliation (no "supplier invoice amount" field to compare against), round-off, balance-due display (deliberately omitted — no authoritative formula).

**List:** search box (invoice/TP/supplier substring), columns Invoice | TP | Supplier | Date | Total | Status | Actions (View, Confirm on drafts). DIRECT badge for `excise_exempt`. **Missing:** status filter chips, date filter, supplier filter, item-count column, stock-impact column, import-source marker (a TP-imported draft is indistinguishable from a manual draft except `notes='TP import …'`).

---

## 8. Current Import Preview Audit

The preview modal answers "what will be created" only partially:

| Question | Today |
|---|---|
| Supplier per TP | ✅ name + match badge (scm_party_code / name / "new supplier") |
| TP number / date | ✅ `auto_tp_no` per card; tp_date inside commit, not displayed |
| Line identity | ✅ item_name, size, qty, batch, MRP, bulk liters |
| Line match state | ✅ binary: ✓ name/code vs "new" |
| Counts | ✅ unmatched_suppliers, unmatched_lines, total_purchases |
| **Row status taxonomy** | ❌ only matched/new — no AMBIGUOUS, PRICE CHANGED, UNIT/SIZE MISMATCH, DUPLICATE, MISSING DATA, READY |
| **Stock impact** | ❌ no current → +qty → after |
| **Purchase value** | ❌ no per-TP or grand total shown (computed silently as qty·MRP) |
| **CSV-vs-calculated reconciliation** | ❌ n/a — file has no totals to reconcile against |
| **Duplicate warning** | ❌ only detected at commit, surfaced after the fact |
| **Fix shortcuts** | ❌ none — unmatched auto-creates on commit |
| **Per-line action** | ❌ no "match to existing", no "skip line", no edit |

---

## 9. Current Matching Engine Audit

Exact-match only, two keys each:

- **Supplier:** `scm_party_code` (exact) → `lower(name)` (exact). No fuzzy/alias/phonetic.
- **Item:** `scm_item_code` (exact) → `lower(name)` (exact). **Size-blind**: "Brand X 750ml" and "Brand X 375ml" with the same `item_name` text but different `size` column both match the same inventory row — the parser keeps `bottle_size_ml` on the line but the matcher never compares it. First-imported size wins; subsequent sizes silently attach to it.
- **No ambiguity state**: a name that could match multiple rows isn't detected (query returns first row).
- **No change detection**: matched items aren't compared on MRP/size/case — a supplier MRP revision is invisible.
- **No manual remap**: preview offers no way to point an unmatched row at an existing item.

---

## 10. Current Pending/Error Handling

- Parse failure → toast error, nothing written. Malformed file → "Not a TPDetails HTML export".
- Unmatched supplier → auto-created at commit (name + scm_party_code + district).
- Unmatched item → auto-created at commit as Liquor/bottles with size/case/MRP/ABV/SCM code.
- Duplicate TP → skipped at commit, reported in a post-commit modal with link to the existing purchase.
- **There is no pending state.** Nothing is held for review; the only choices are "commit everything (auto-creating whatever is unmatched)" or "cancel the whole import". A row with a blank item_name would create a purchase line with `item_name=''` — no required-field validation on lines.

---

## 11. Current Stock Destination Audit

| Concept | DB source | Authoritative? | Purchase affects it? | UI screen | Notes |
|---|---|---|---|---|---|
| Store Stock | `inventory_items.store_stock` | ✅ Yes — stock-IN ledger | ✅ `addToStore` on confirm | BarStock/KitchenStock "Store" column | The only purchase destination |
| Counter Stock | `inventory_items.counter_stock` | ✅ Yes — consumption source | ❌ Never | BarStock "Counter" column | Filled by manual `issueToCounter` |
| Kitchen Stock | `inventory_items WHERE is_liquor=0` | Derived view (C) | Indirectly — same store_stock | `KitchenStock.jsx` | Not a separate ledger |
| Bar Stock | `inventory_items WHERE is_liquor=1` | Derived view (C) | Indirectly — same store_stock | `BarStock.jsx` | Not a separate ledger |
| Raw Material | `inventory_items` non-liquor rows | Same table | Same store_stock | KitchenStock + recipe editor | `purchase_unit/consumption_unit/conversion_qty` exist but unused by purchase flow |
| Liquor Stock | `inventory_items` liquor rows | Same table | Same store_stock | BarStock | Peg sales consume counter_stock fractionally |
| `current_stock` | `inventory_items.current_stock` | ⚠️ Legacy denormalized | ❌ Not updated by V2 | Read by badges/totals/excise | **Drifts** — see §4 finding |

No third stock system exists or is needed. "Stock destination" for a purchase line is always `store_stock`; the bar/kitchen split is a display concern via `is_liquor`.

---

## 12. Current Atomicity Audit

- `import:commitTP`: single `BEGIN…COMMIT` around all purchases + suppliers + items + lines; `ROLLBACK` on any throw; `saveDb()` after commit. ✅ Atomic per file.
- `purchases:create`: `BEGIN` → purchase + items → optional confirm → `COMMIT`; nested-tx flag (`db._inTx`) lets `PurchaseService`/`StockService` join the outer transaction. ✅ Atomic.
- `confirmPurchase` / `cancelConfirmedPurchase`: service-level `_inTransaction`, validate-all-then-mutate ordering. ✅ Atomic; rollback proven by tests N/O/P (one bad line → zero stock, zero movements, purchase stays draft).
- **Failure modes covered:** purchase without stock (impossible — same tx), stock without purchase (impossible), partial items (impossible — validate-first), duplicate movement (double-confirm throws `invalidStateTransition`; double-cancel throws `ALREADY_REVERSED`), inconsistent supplier totals (no supplier rollup exists to corrupt).
- **Residual risk:** `import:commitTP` runs its own `BEGIN` — if called while another tx is open it would error (no `_inTx` nesting there); in practice it's only called from the preview modal. `saveDb()` failure after COMMIT would lose the write on restart — the sql.js model holds the DB in memory and persists via `saveDb`; a crash between COMMIT and saveDb loses the transaction. Same exposure exists app-wide (billing included) — documented, not introduced here.

---

## 13. Current Duplicate / Re-import Audit

| Scenario | Behavior |
|---|---|
| Same file imported twice | First commit creates drafts; second commit: every TP hits the `tp_number+tp_date+supplier_id` check → all skipped → duplicates modal lists them. ✅ No double stock (drafts never stocked anyway; even confirmed, the dup check runs before insert). |
| Same TP, edited quantities | tp+date+supplier still matches → skipped as duplicate. ⚠️ A legitimately corrected re-export is **blocked**, not diffed — no "re-import changed file" path. |
| Same TP, different supplier spelling | Supplier unmatched → new supplier created → dup check keys on the NEW supplier_id → **not detected** → duplicate draft created. ⚠️ Edge case. |
| No TP number rows | Fingerprint: supplier+tp_date+total+`notes LIKE 'TP import%'` — reasonable, but total is MRP-based so a price edit defeats it. |
| Manual purchase with same TP typed in | No dup check on `purchases:create` — only the import path checks. ⚠️ A hand-entered TP purchase can duplicate an imported one. |

---

## 14. Industry UX Research

Sources: Toast support docs (Orders & deliveries, Retail Purchasing & Receiving), Square Support (Create/manage purchase orders, Stock overview), Lightspeed X-Series & R-Series support (Receiving purchase orders, Stock control, Shipment History), GoFrugal community KB (Purchase Invoice, Stock Update Entry, Business Configuration), Petpooja product/blog (Purchase Manager, Invoice workflow).

Common pattern across all five: **order → receive → reconcile**, with receiving as a distinct, per-line, partial-capable act; cost captured at receiving for COGS/FIFO; mismatch surfaced, never silently reconciled.

---

## 15. Toast comparison

| Toast pattern | HotelBarDost current | Gap |
|---|---|---|
| Orders & deliveries page: summary chips (committed value, ordered, received, partially received) + filterable PO table | Flat list, search only | Status chips/filters |
| PO states: draft / ordered / partially received / received / voided | draft / confirmed / paid / cancelled | No ordered/partial states |
| Receive button per PO; per-line received / later / "Won't be received" | Confirm = all-or-nothing per purchase | Partial receiving |
| Receive via invoice (no PO needed) | Manual entry = equivalent | ✅ covered |
| Receiving units (case→each conversion on item) | `case_size`/`qty_cases` stored, not converted | Unit conversion at receiving |
| Cost saved per item at receiving → COGS/FIFO | rate stored per line; `cost_per_unit` on item NOT updated by purchase | Cost refresh on receive |
| Edit PO while draft/ordered; received lines locked | Draft lines editable via re-compose; confirmed locked | ✅ comparable |

## 16. Square comparison

| Square pattern | HotelBarDost current | Gap |
|---|---|---|
| Receive All / Receive None / per-line partial receive | Confirm-all or nothing | Partial receiving |
| Unit cost saved at receiving; price/margin surfaced | rate on line; no margin display | Cost→price surfacing |
| Damaged/lost marking at receiving, excluded from COGS | No damaged state | Damage/short receiving |
| Vendor create inline during PO | "+ New" supplier modal | ✅ covered |
| Whole-number-only quantities (documented limit) | REAL quantities — supports fractional | ✅ better for liquor pegs |
| FIFO COGS from received costs | `cost_per_unit` static; no FIFO | Cost accounting depth |

## 17. Lightspeed comparison

| Lightspeed pattern | HotelBarDost current | Gap |
|---|---|---|
| Stock control → Orders; receive full or partial; multiple deliveries under one PO (Order breakdown tab) | Single-shot confirm | Multi-delivery |
| Check-in workflow: scan barcode or type qty per line, then "Add Received To Inventory" | No scan; confirm flips all lines | Barcode receiving |
| Edit partially-received orders (qty can't drop below received) | n/a — no partials | — |
| Shipment History per PO (each delivery, qty, date, invoice ref) | Single purchase row; movements exist but no per-delivery grouping | Delivery history view |
| Status colors: Open / Ordered / Check-in red / Check-in green / Finished | StatusBadge draft/confirmed/paid/cancelled | Richer states |

## 18. GoFrugal comparison

| GoFrugal pattern | HotelBarDost current | Gap |
|---|---|---|
| Invoice-vs-calculated variance threshold: confirm dialog when |inv − calc| > configured limit | No invoice-amount field to reconcile | Value reconciliation |
| Offline stock update: purchase saved as "offline stock" (highlighted), authorized user later checks & updates with checked-by name | Draft→confirm is the same shape (draft = unstocked, confirm = stock update) | ✅ conceptually covered — add "checked by" audit |
| Stock update capped at purchased qty | n/a for purchases; adjustments uncapped via `adjustStock` | — |
| Three-way PO–GRN–invoice match flags discrepancies before payment | No PO/GRN split | Reconciliation depth |
| Pending approval queue for stock updates | Draft list is the queue | ✅ covered |

## 19. Petpooja comparison

| Petpooja pattern | HotelBarDost current | Gap |
|---|---|---|
| PO tickets raised from POS; supplier rate cards (Excel upload) | No rate-card concept | Supplier price lists |
| Best Match: lowest-price vendor per item | No price comparison | — |
| PO → purchase bill one-tap convert on delivery | Import → draft → confirm is the same arc | ✅ comparable |
| Auto stock update on purchase; debit note for short/damaged | Auto on confirm; no debit-note/short handling | Short/damaged receiving |
| Supplier outstanding balance tracking | `paid_amount` stored; no balance view | Supplier ledger |

## 20. HotelBarDost-specific gaps (consolidated)

1. **Preview is informational, not reconciliatory** — no stock impact, no value, no per-row status beyond matched/new.
2. **No fix-pending workflow** — unmatched auto-creates; no "match to existing", no skip, no edit before commit.
3. **Size-blind matching** — same-name different-size collisions attach to the first item.
4. **No ambiguity/change detection** — exact match or nothing; MRP/size changes invisible.
5. **Duplicate detection is commit-time only** and keyed to supplier_id — a respelled supplier defeats it; manual purchases have no dup check at all.
6. **MRP-as-rate** — TP file carries no purchase rate; `rate = mrp` makes purchase value a retail figure, and `cost_per_unit` is never updated by any purchase path.
7. **`current_stock` drift** — legacy column read by BarStock/KitchenStock badges and excise opening; never written by StockService.
8. **No partial receiving** — confirm is all-or-nothing; a short shipment forces editing the draft first.
9. **No damaged/short receiving state** — can't mark "received 20 of 24, 4 broken".
10. **Kitchen/raw-material has no import path** — TP is liquor-only; food purchases are fully manual with no unit conversion (`purchase_unit`/`conversion_qty` unused).
11. **No supplier purchase history / last-rate display** — data exists (`purchase_items.rate` per supplier per item) but isn't surfaced.
12. **No import-source marker / batch grouping** — TP drafts blend into the list; no "review import batch" state.
13. **Item picker doesn't scale** — dropdown-only, no search/scan/code entry for 517+ items.
14. **New-item completeness** — auto-created items get NULL `excise_class`, `origin`, `purchase_unit`, `consumption_unit`, `conversion_qty`, `min_stock_level`, `cost_per_unit` — peg sales work (bottle_size_ml set) but excise classification and reorder thresholds are blank.
15. **No required-field validation on import lines** — blank item_name/qty can commit.

---

## 21. Recommended UX flow (proposal — no code)

```
IMPORT TP        → pick file (existing)
ANALYZE          → parse + match + classify every row (extend previewTP)
RECONCILE        → preview screen: summary chips + per-TP cards + row states
FIX PENDING      → grouped action bar → targeted dialogs (match/create/skip)
READY            → all rows MATCHED or explicitly NEW/SKIP; duplicates acknowledged
CONFIRM          → one atomic commit → draft purchases (unchanged backend)
RECEIVE          → per-draft confirm (existing) — optionally per-line later
RESULT           → post-commit summary: purchases created, stock added, skipped
```

Screens/modals needed (all frontend; backend already supports the commit shape):

- **Import Preview (upgrade existing modal → full screen or xl modal):** summary header (licensee, TPs, rows, matched/new/pending/dup counts, est. value, est. bottles), per-TP card, per-row status chip + action.
- **Match Item dialog:** search inventory (name/code/size), pick candidate or "Create new" (prefilled from row), or "Skip line".
- **Match Supplier dialog:** same pattern against suppliers.
- **Resolve Duplicate dialog:** shown in preview when tp+date+supplier-name matches an existing purchase — options: skip (default), view existing.
- **Post-commit result panel:** created/skipped counts, per-purchase link, "Confirm all now?" shortcut (sequential confirmPurchase calls — each already atomic).

## 22. Recommended Pending/Fix workflow

Grouped actions, never one blind fix-all:

```
N ROWS NEED ATTENTION
[ Match 4 unmatched items ]     → Match Item dialog, one row at a time, queue-advances
[ Create 2 new suppliers ]      → confirm dialog listing name+code+district → bulk create
[ Review 1 possible duplicate ] → Resolve Duplicate dialog
[ Skip 2 rows ]                 → mark skip; excluded from commit payload
```

Rules: every auto-create shows exactly what will be inserted before it happens; skips are explicit and visible in the commit summary; the commit button stays disabled until zero rows are in an unresolved state (unmatched-without-decision).

## 23. Recommended Purchase screen

Keep the current list + modal; add:

- Status filter chips: All / Draft / Confirmed / Paid / Cancelled (+ "TP import" source chip via `notes LIKE 'TP import%'` or a future `source` column).
- Columns: + Items count, + Source (TP/Manual/Direct badge — DIRECT already exists).
- Row action on drafts: "Review" (opens the same modal read-only-ish) in addition to Confirm.
- Entry modal additions (incremental, no schema change): item typeahead search (name + scm_item_code + barcode), current store/counter stock echo on the selected item, last purchase rate for (item, supplier) from `purchase_items` history, invoice-amount field for variance display vs computed total.

## 24. Recommended Import Preview (spec)

Header: licensee, file name, import date. Chips: TPs · Rows · Matched · New · Pending · Duplicates · Est. bottles · Est. value (Σ qty·MRP, labeled "at MRP" since no cost exists).

Row states (all derivable today): `MATCHED` (code|name) · `NEW ITEM` · `NEW SUPPLIER` · `DUPLICATE TP` (tp+date+supplier-name vs purchases) · `SIZE MISMATCH` (name matches but bottle_size_ml differs) · `MISSING DATA` (no item_name or qty≤0) · `SKIPPED` (user) · `READY`.

Per-TP card: supplier line + match action; lines table with status chip + per-row action (Match / Create / Skip); footer: [Cancel] [Create N Draft Purchases] (disabled while pending>0 unless all pending are explicitly skipped).

## 25. Safe auto-create rules

**AUTO-CREATE SAFE (with shown confirmation):**
- Supplier from TP row — name + scm_party_code + district are complete and non-destructive.
- Liquor inventory item — when name + bottle_size_ml + case_size + scm_item_code all present (MRP/ABV optional); category='Liquor', unit='bottles' matches existing convention.
- Purchase + purchase_items — the commit itself.

**AUTO-CREATE WITH CONFIRMATION:**
- Item missing bottle_size_ml or scm_item_code — create but flag "incomplete" for later edit.
- Supplier name-only match (no scm code) — confirm before linking, else create new.

**MANUAL ONLY:**
- Matching an unmatched row to an existing item (user picks).
- Any size/unit discrepancy resolution.
- Setting `excise_class`, `origin`, `cost_per_unit`, `min_stock_level` on new items.
- Re-import of a changed-but-same-TP file.
- Anything touching `counter_stock`, recipes, menu prices, tax.

## 26. Manual-only rules (hard boundaries)

Never auto: guess an existing item on partial name similarity; guess bottle size/case; guess unit conversion; guess tax; guess stock destination (always store_stock anyway); guess excise classification; create non-liquor items from a TP file; overwrite `cost_per_unit`/`mrp` on matched items without showing the diff; delete or merge suppliers.

## 27. Data integrity requirements

- Purchase + items + stock + status remain one transaction (already true — keep it).
- Import commit remains all-or-nothing per file (already true).
- Duplicate check must run at **preview** (warn) and **commit** (enforce); key on tp_number+tp_date+supplier-name-normalized, not supplier_id alone.
- New-item inserts must carry every field the file provides (already true) and must not overwrite existing item fields on match.
- `purchase_items.rate` semantics need a decision: keep MRP-as-rate (label it) or add a real cost field — do not silently continue mixing retail value into a rate column.
- `current_stock` must either be resynced (store+counter) at write points or UI/excise must read logical stock — pick one; do not add a third convention.

## 28. Offline requirements

Already satisfied: file parse is local fs, matching is local SQL, commit is local tx, no network anywhere in the path. Keep it that way — no cloud lookup for items/suppliers. Crash safety: same sql.js COMMIT→saveDb window as the rest of the app; a "backup before import" is unnecessary because import only creates drafts (no stock) — the destructive step is confirm, which is already atomic and reversible via cancel.

## 29. RBAC requirements

Current: `/import` route owner+manager; `/purchases` owner+manager; confirm/delete same. Recommendation: keep import + commit owner/manager; allow cashier nothing here (matches existing matrix). If a "reviewed by" concept is added (GoFrugal-style checked-by), record `created_by`/`confirmed_by` — `created_by` already exists on purchases; confirmation actor is not currently stamped (updateStatus receives userId but doesn't persist it — minor gap).

## 30. Keyboard requirements

Current: Enter-to-add inside composer inputs (good); modal Enter-to-save deliberately disabled (correct — prevents partial saves); Esc/Tab-trap via shared Modal. Missing for counter-speed entry: Tab order audit across composer → Add → grid; Ctrl+S save-draft; Ctrl+F focus search; ↑/↓ row nav in items grid (pattern exists in BarStock/KitchenStock); barcode input is just fast keyboard — works once a code field exists. Do not break POS shortcuts (F1 help, etc.) — purchase modal is a separate route, low risk.

## 31. Test plan (future matrix)

Existing coverage (`phase5.purchase.test.js`): confirm, stock effects, one-movement-per-line, multi-item, double-confirm, cancel-confirm, invalid qty (NaN/0/neg), dangling item rollback, movement-failure rollback, full cancel reversal, double-cancel. Extend with:

1. Perfect TP file → preview all matched → commit → confirm → store_stock +N, movements N
2. Missing supplier → auto-create → scm_party_code stored
3. Missing item → auto-create → liquor defaults + size/case/mrp/abv/scm stored
4. Ambiguous name (two same-name items diff size) → flagged, not silently first-matched
5. Duplicate TP re-import → skipped, listed, no draft
6. Duplicate invoice/TP via manual create → (currently unguarded — test documents gap)
7. MRP changed on matched item → flagged PRICE CHANGED (future), item untouched
8. Tax mismatch — n/a (import always tax 0)
9. Unit mismatch — n/a (always bottles) but size mismatch → flagged
10. Missing TP number → fingerprint dedupe path
11. Missing/zero/negative quantity → line rejected or flagged MISSING DATA
12. Missing rate → MRP fallback documented behavior
13. Multiple TPs in one file → N purchases, one tx
14. Multiple suppliers in one file → per-TP supplier resolution
15. Partial stock (confirm some drafts, leave others) → independent
16. Malformed CSV/HTML → parse error, nothing written
17. Empty file → parse error or zero-purchase preview
18. Same file twice → second run all-duplicates
19. Import interrupted mid-commit → rollback, no partial purchase
20. Confirm interrupted → rollback, draft intact, no movements
21. Restart after import → drafts persist (saveDb committed)
22. Offline import → works (no network)
23. Large file (500+ rows) → preview renders, commit atomic
24. Liquor purchase → excise register shows receipt on date
25. Kitchen item manual purchase → store_stock up, no excise entry
26. Mixed manual purchase (liquor+kitchen lines) → TP gate applies (liquor present)
27. Existing + new items mixed → correct split
28. Existing + new suppliers mixed → correct split
29. Historical purchases unaffected by re-import
30. Excise unaffected except legitimate receipt; excise_exempt stays hidden
31. `current_stock` drift documented: after confirm, store+counter correct, current_stock stale (until fixed)
32. Cancel confirmed purchase → reversal movements, stock restored, excise receipt removed
33. Delete draft → gone; delete confirmed → rejected
34. updateTp on direct purchase → clears excise_exempt, receipt appears
35. Blank item_name line → flagged MISSING DATA, cannot commit unresolved

## 32. Implementation phases (recommended order)

- **Phase A — Preview depth (frontend + previewIPC only):** row-status taxonomy, duplicate pre-check, size-mismatch flag, est. value/bottles, per-row Match/Create/Skip, grouped pending actions. Zero schema change; commitTP payload gains `skip` + explicit `inventory_item_id`/`supplier_id` overrides (shape already accepted).
- **Phase B — Entry UX:** item typeahead (name/code/barcode), stock echo, last-rate display, status filter chips, source badge.
- **Phase C — Data hygiene:** `current_stock` resync decision; confirmed_by stamping; manual-create duplicate check; new-item completeness prompt (excise_class etc.).
- **Phase D — Receiving depth (optional, needs design):** per-line received qty / partial receiving / damaged marking — requires new persisted state (`received_qty` on purchase_items or delivery rows) — **do not start without explicit approval; changes the status model.**
- **Phase E — Cost accounting (optional):** real purchase rate capture, cost_per_unit refresh policy, supplier rate history view.

## 33. Risk register

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Size-blind match attaches 375ml to 750ml item | Medium | Wrong stock + wrong excise bucket | SIZE MISMATCH flag in Phase A |
| Respelled supplier defeats dedupe → duplicate draft | Medium | Double stock on confirm | Name-normalized dedupe + preview warning |
| MRP-as-rate inflates "purchase value" | Certain (by design) | Misleading totals; COGS wrong if ever consumed | Label "at MRP"; Phase E real cost |
| `current_stock` drift misleads badges/excise | Certain (ongoing) | Display/excise inaccuracy | Phase C resync decision |
| Blank-line commit creates garbage rows | Low | Dirty data | MISSING DATA state blocks commit |
| Manual create bypasses dup check | Medium | Duplicate TP purchase | Phase C check in purchases:create |
| Auto-created items lack excise_class | Certain | Register misclassification | Phase C completeness prompt |
| Partial-delivery reality vs all-or-nothing confirm | Medium | User edits draft to match truck — acceptable workaround today | Phase D if client needs it |

## 34. Open questions requiring client confirmation

1. Does the TPDetails file ever carry a **purchase rate/cost** column not in the current 27-col layout? (Determines whether MRP-as-rate is a stopgap or permanent.)
2. Is **partial receiving** a real scenario (short shipments from the wholesaler), or does the TP always arrive complete?
3. Should a **corrected re-export** of the same TP update the existing draft, or stay blocked?
4. Are **kitchen/raw-material purchases** ever imported from a file, or always manual?
5. Is `cost_per_unit` meant to track **latest purchase rate** (auto-refresh on confirm) or stay manual?
6. Who confirms purchases at the hotel — owner only, or manager too (confirmed_by stamping)?
7. Are **damaged/broken bottles** on receipt a thing to record, or handled informally?
8. Should `excise_class`/`origin` be required on auto-created liquor items for the register?

## 35. Final readiness verdict

# YELLOW

**Why not GREEN:** the expected workflow — preview *everything*, reconcile, fix pending with shortcuts, then commit — is not what exists. The preview shows matched/new only; there are no pending states, no fix shortcuts, no stock or value impact, no duplicate warning until after commit, and matching is exact-only with a known size-blindness. `current_stock` drift is a live data-consistency issue in the display layer.

**Why not RED:** the hard part is already right — offline parse, read-only preview, atomic commit, draft→confirm separation, single stock authority, reversal ledger, duplicate enforcement at write time, excise integration, and a real test suite. Every gap above is additive work on a stable spine; nothing requires redesigning billing, stock, or the purchase model.

**Recommended next step:** Phase A (preview depth + pending/fix workflow) — highest workflow value, zero schema risk, entirely within the existing `previewTP`/`commitTP` contract.
