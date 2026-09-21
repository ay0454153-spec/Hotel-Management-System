# Purchase Entry — Client Spec Gap Audit (VERIFIED)

**Date:** 2026-09-20 · **Type:** Read-only audit · **Code changes:** NONE
**Verification:** Every claim below was re-checked against the codebase on 2026-09-20; each row cites `file:line` evidence.
**Spec source:** `C:\Users\sachR\Downloads\Purchase_Entry_UI_Explanation_v2.pptx` (11 slides, extracted verbatim)
**Codebase:** `hotelbardost-app` — Electron + React + sql.js (SQLite), schema v28

---

## 1. Executive Summary

The client's PPT describes a **keyboard-first, single-screen purchase bill entry** (dealer header → fast item entry → mini item list → charges/payment summary → bottom action bar), replacing the current **list-screen + modal** design (`Purchases.jsx:525` — `Modal size="5xl"`).

**Verdict:** the overwhelming majority of the spec is achievable as a **frontend redesign over the existing backend**. The production-safe core — `PurchaseService` (atomic confirm/cancel, `PurchaseService.js:61-146`), `StockService` (store-only posting + IN movements, `StockService.js:167-209`), `ReversalService` (reversal metadata, `ReversalService.js:15-94`), TP import/reconciliation (`tpParser.js`/`tpPreview.js`/`tpCommit.js`), and the movement-derived Excise register (`ExciseReportService.js:218-337`) — already implements the lifecycle the PPT describes, including "TP present → Stock + Excise / TP absent → Stock only" (implemented as `excise_exempt` + a confirm-time TP gate, `Purchases.jsx:274-276`).

**Real backend gaps are small and optional:** dedicated Freight and Stamp Duty columns (generic `extra_charges` exists, `schema.js:255`), Balance/Final-Payable columns (derivable), auto purchase-bill numbering (sales `bill_sequences` is a different document — phase6 migrations, `db.js:11`), a purchase edit IPC (drafts are delete-and-recreate today), and a backdate-permission setting. Everything else is frontend-only.

---

## 2. Client Requirements Extracted From PPT

### Slide 1 — Objective
One bill, many items, fast entry; each item appends to a mini list; final posting to Stock/Excise must be correct. Flow: `Dealer → Bill Details → Product Search → Quantity → Purchase Price → TP → Stock/Excise`.

### Slide 2 — Screen structure
- **Header:** Dealer Name 🔎 · Bill No. [Auto/Manual] · Bill Date [Today] · Import · New Bill · Dealer Address (auto show) · Reference/Remark · Bill Type · Entry Status / Locked Fields
- **Entry:** Liquor Type · Search Product/Brand 🔎 · Qty · Purchase Price · Menu Price / Total / TP
- **Mini list:** `Product | Brand | Qty | Purchase Price | Menu Price | Total | TP | Stock | Excise`
- **Summary:** Total Qty · Total Amount · Stock + Excise Status
- **Buttons:** Add Item/Enter · New Bill · Save/Post · Cancel/Clear · Calculate · Next Bill · Add New Bill · Previous Bill · Close Bill
- **Charges:** Freight ₹ · TCS ₹ · Stamp Duty ₹ · Paid ₹ · Balance ₹

### Slide 3 — Bill header
Dealer search/select auto-loads saved dealer info; Bill Number manual or auto per software setting; Bill Date defaults to today, manual change allowed; **backdated entry permission is setting-controlled**; New Bill resets header, previous bill stays saved.

### Slide 4 — Product entry
Keyboard-first. Liquor Type: **Kitchen / Liquor**. Typing opens matching product list ("Royal Stag" → 180/375/750ml variants). Brand/pack size saves with the item. Qty → cursor moves to Purchase Price. Enter adds item to mini list and readies next entry.

### Slide 5 — Purchase price rule
**`Unit Purchase Price = Total Purchase Price ÷ Quantity`** — operator enters TOTAL price (₹2,500 for 10 bottles → ₹250/bottle). Rounding rule (2 decimals) to be a software setting. After Enter, focus moves to Menu Price/Total.

### Slide 6 — TP / Excise / Stock rule
```
TP given?  YES → ✓ Stock add  ✓ Excise add  ✓ TP saved
           NO  → ✓ Stock add  ✗ Excise       TP blank/optional
```

### Slide 7 — Field lock / jump logic
New Bill → Dealer select → details load → **header fields lock** (unlock only via Edit) → product entry → Enter → mini list → next product. Prevents accidental Dealer/Bill No/Date changes.

### Slide 8 — Mini window
Each Enter shows the item immediately. Columns: `# | Product | Brand | Qty | Purchase | Menu Price | Total | TP No. | Stock | Excise` with ✓/— ticks. Summary: Total Items, Total Qty, Total Amount, Stock Items count, Excise Items count.

### Slide 9 — End-to-end workflow
`New Bill → Bill No+Date → Dealer+Address → Type → Search → Qty → Price (Total→Unit) → Menu Price/Total → TP (optional) → Post → Mini List`. TP → Excise+Stock; no TP → Stock only.

### Slide 10 — Developer checklist
Master data (Dealer, Product, Brand/Variation, Liquor Type, Menu Price); header fields; searchable product; Enter/Tab focus + header lock; unit-price calc + rounding setting; per-item stock posting + TP-conditional excise; mini list edit/delete + posting status; validation (qty>0, price≥0, duplicate/invalid product, TP optional); **atomic save: header + items + stock + excise in one transaction**.

### Slide 11 — Actions + payment
Calculate · Next Bill · Add New Bill · Previous Bill · Close Bill · Freight · TCS · Stamp Duty · Paid · Balance. `Final Payable = Bill Total + Freight + TCS + Stamp Duty; Balance = Final Payable − Paid`. Saved to bill summary and DB. `Balance > 0 = payable remains`.

---

## 3. Current Purchase UI Audit

Route `/purchases` → `Purchases.jsx` (987 lines), guarded `['owner','manager']` (`App.jsx:368`). Screen = filterable purchase **list** + **New Purchase modal** (`Purchases.jsx:525`, `size="5xl"`) composed of `PurchaseHeader` → transporter `<details>` (`Purchases.jsx:551-567`) → `PurchaseStockEntry` → `PurchaseItemsGrid` → `PurchaseSummary`. Modals: Add Supplier (`:591`), View (`:606`), TP-confirm (`:655`), TP-edit (`:890`), TP reconcile (`:684`), TP match picker (`:836`), delete/cancel confirms (`:906/:912`), duplicate-TP notice (`:920`).

### A. Header fields vs client spec

| Client field | Status | Evidence |
|---|---|---|
| Supplier/Dealer | **EXISTS** | `PurchaseHeader.jsx:21-28` — native `<select>`; `+New` → supplier modal `:29-35` |
| Supplier search | **PARTIAL** | Native select only; real typeahead exists only inside TP match dialog (`Purchases.jsx:853-865`) |
| Supplier address auto-show | **EXISTS** | `PurchaseHeader.jsx:38-40` — `supplier.address` echo |
| Bill number (manual) | **EXISTS** | `PurchaseHeader.jsx:42` — `invoice_number` free text |
| Auto bill number | **MISSING** | No purchase numbering anywhere; `bill_sequences`/`BillService` are sales-only (phase6, `db.js:11`) |
| Bill date | **EXISTS** | `PurchaseHeader.jsx:47`; defaults today via `emptyForm` (`Purchases.jsx:40`) |
| Backdate permission | **PARTIAL** | Date freely editable; no setting gate exists |
| Reference / Remark | **PARTIAL** | `notes` in `emptyForm` (`Purchases.jsx:40`) and sent in payload (`:278`), but **no UI input binds it** — only TP import writes it (`tpCommit.js:108`) |
| Bill type | **MISSING** | No column/field; nearest = `excise_exempt` checkbox (`PurchaseHeader.jsx:54-65`) |
| Entry status | **PARTIAL** | `status` shown in list (`Purchases.jsx:504`) and view modal (`:626`); not inside entry form |
| Locked header fields | **MISSING** | No lock state; all inputs always editable |
| New Bill | **PARTIAL** | `openNewPurchase` (`Purchases.jsx:262-266`) is a TopBar button (`:417`), not in-form |
| Import | **EXISTS** | "Import TP" TopBar (`Purchases.jsx:414-416`) → `import:pickFile('tp')` (`:104`) |
| Liquor Type | **EXISTS** | BAR/LIQUOR ↔ KITCHEN segmented (`PurchaseStockEntry.jsx:93-100`) → `is_liquor` filter (`Purchases.jsx:173`) |
| Inward No/Date, TP Date, Manual TP, Received Date, Transporter×8 | **EXISTS** (beyond spec) | `PurchaseHeader.jsx:43,48,88-89`; `Purchases.jsx:551-567` |

### B. Product entry vs client spec

| Client field | Status | Evidence |
|---|---|---|
| Kitchen/Liquor classification | **EXISTS** | `PurchaseStockEntry.jsx:93-100`; `Purchases.jsx:173` |
| Product search | **EXISTS** | Typeahead on name+`scm_item_code`+`barcode`+`bottle_size_ml`, top-30 (`PurchaseStockEntry.jsx:31-36`); Enter picks first (`:131-135`) |
| Brand/variation | **PARTIAL** | Variants are separate `inventory_items` rows; brand embedded in name (`:114`, `:156`) |
| Size display | **EXISTS** | `bottle_size_ml` → `sizeLabel` (`PurchaseStockEntry.jsx:55-57,181-183`) |
| Quantity | **EXISTS** | `entry.quantity` (`:196`) |
| Purchase price | **CONFLICT (semantic)** | UI captures **unit rate** (`:203-204` "Purchase Rate"); client enters **line total** — see §10 |
| Menu price | **MISSING (UI)** | Not fetched/shown; derivable via `menu:getItems` (`menu.js:54-75` returns `mi.*` incl. `price`+`inventory_item_id`) or `inventory_items.mrp` (`schema.js:198`) |
| Total | **EXISTS** | `lineTotal = q*r*(1+tx/100)` (`PurchaseStockEntry.jsx:61`, display `:239`) |
| TP number (line) | **EXISTS** | `entry.tp_no` (`:217`) → `purchase_items.tp_no` |
| Batch / MFG / MRP / Cases | **EXISTS** | `:221,:225,:229,:233` |
| Enter-to-add | **EXISTS** | Section `onKeyDown` → `onAdd()` (`:68-73`); typeahead isolates Enter/Escape (`:128-142`) |
| Programmed focus jumps | **PARTIAL** | Native DOM order only; no Qty→Price→Menu→TP focus chain |
| Duplicate item handling | **MISSING** | `addLine` always appends (`Purchases.jsx:198-205`) — no merge/warn |
| Custom (unlinked) item | **EXISTS** (beyond spec) | `pickCustom` (`PurchaseStockEntry.jsx:47-52`), name input `:186-191` |

### C. Mini grid vs client spec

`PurchaseItemsGrid` columns (`:31-40`): `Type | Item(+meta) | Category | Size | Qty | Unit | Rate | Tax% | Total | actions`.

| Client column | Status | Evidence |
|---|---|---|
| # | **MISSING** | Index `i` exists (`:44`) but not rendered |
| Product | EXISTS | `l.item_name` (`:62`) |
| Brand | PARTIAL | `category` column (`:65`); brand lives in item name |
| Qty | EXISTS | `:67` |
| Purchase Price | EXISTS | `rate` — unit price (`:69`) |
| Menu Price | **MISSING** | No column; not in line state |
| Total | EXISTS | `total_amount` (`:71`) |
| TP No. | PARTIAL | Meta subline `TP <no>` (`:46`), not a column |
| Stock ✓ | **MISSING** | Derivable: `inventory_item_id` present → posts to store |
| Excise ✓ | **MISSING** | Derivable: liquor + TP + !`excise_exempt` |
| Edit / Delete | EXISTS | `:74-75` → `editLine`/`removeLine` (`Purchases.jsx:210-223`) |
| Item count | PARTIAL | Badge on grid header (`PurchaseItemsGrid.jsx:15-19`) |

### D. Summary vs client spec

| Client field | Status | Evidence |
|---|---|---|
| Total Items | PARTIAL | Grid badge only (`PurchaseItemsGrid.jsx:16-18`) |
| Total Qty | **MISSING** | Not computed anywhere |
| Total Amount | EXISTS | `subtotal = Σ total_amount` (`Purchases.jsx:232`; display `PurchaseSummary.jsx:19-20`) |
| Tax | EXISTS (beyond spec) | `taxAmount` (`Purchases.jsx:233`; `PurchaseSummary.jsx:23-24`) |
| Freight | **MISSING** | No column/UI; `extra_charges` (`schema.js:255`) is nearest |
| TCS | **PARTIAL** | `tcs_percent` — percent input (`PurchaseSummary.jsx:33`), PPT shows ₹ |
| Stamp Duty | **MISSING** | Nothing anywhere |
| Paid | **EXISTS** | `paid_amount` (`PurchaseSummary.jsx:41`; `schema.js:252`) |
| Balance | **MISSING** | Deliberately omitted — `PurchaseSummary.jsx:8` comment: "No Balance is shown — no authoritative formula exists" |
| Final payable | **MISSING** | Derivable |
| Discount / Extra charges | EXISTS (beyond spec) | `PurchaseSummary.jsx:29,:37` |

### E. Actions vs client spec

| Client action | Current | Status | Evidence |
|---|---|---|---|
| Save/Post | "Confirm & Update Stock" → `handleSave('confirmed')` | EXISTS | `Purchases.jsx:535,:268-303` |
| Save draft | "Save Draft" → `handleSave('draft')` | EXISTS | `:534` |
| Cancel/Clear | Modal Cancel | EXISTS | `:533` |
| New Bill / Add New Bill | TopBar "New Purchase" | PARTIAL | `:417,:262-266` |
| Next / Previous Bill | — | **MISSING** | No nav; `getById` exists for view (`:507`) |
| Close Bill | — | **MISSING** | No "close" state |
| Calculate | — | N/A | Totals live-computed (`:232-233`) |
| Import | TopBar "Import TP" | EXISTS | `:414-416` |
| Delete draft | Trash → `purchases:delete` | EXISTS | `:510,:375-384` |
| Cancel confirmed | XCircle → `updateStatus('cancelled')` | EXISTS | `:512,:386-399` |
| View | Eye → `getById` modal | EXISTS | `:507,:606-652` |
| Edit purchase | **TP edit only** | **MISSING** | `openTpEdit`/`saveTpEdit` (`:355-367`); no line/header edit |
| Mark paid | "Paid" → `updateStatus('paid')` | EXISTS | `:511,:369-373` |

---

## 4. Backend IPC Audit — `electron/ipc/purchases.js`

| Handler | Lines | Behaviour |
|---|---|---|
| `purchases:getSuppliers` | `:13-22` | All suppliers ordered by name |
| `purchases:addSupplier` | `:24-36` | INSERT name/phone/email/address/gstin/`scm_party_code`/`district` (`:28-30`) |
| `purchases:getAll` | `:39-53` | Purchases + `supplier_name`, newest first |
| `purchases:lastRates` | `:58-76` | Latest non-cancelled `rate` per `inventory_item_id` (feeds "Last rate" hint) |
| `purchases:getById` | `:78-98` | Purchase + items + `supplier_name` |
| `purchases:create` | `:100-221` | `subtotal = Σ total_amount` (`:133`), `tax_amount = Σ qty·rate·tax%/100` (`:134`); `BEGIN` (`:138`); INSERT **always `status='draft'`** (`:167`) incl. all v21 + `excise_exempt` (col-guarded `:143-156`, value `:187`); items INSERT (`:192-199`); if `status==='confirmed'` → `PurchaseService.confirmPurchase` in same tx (`:203-204`); V1 `paid` compat (`:205-207`); `COMMIT`/`ROLLBACK` (`:210/:213`) |
| `purchases:updateStatus` | `:223-252` | `confirmed` → `confirmPurchase` (`:229`); `cancelled` → `cancelConfirmedPurchase` (`:232`); `paid` only from `confirmed` (`:241-244`) |
| `purchases:delete` | `:254-263` | `PurchaseService.deletePurchase` — draft only |
| `purchases:updateTp` | `:265-281` | Sets `tp_number`/`tp_date`; supplying a TP **clears `excise_exempt`** (`:271-273`) |

**Verified absences:** no `purchases:update`/edit IPC (no `UPDATE purchases SET` for header/lines anywhere) — drafts are delete-and-recreate; no auto-numbering; no balance/final-payable computation; no backdate permission check.

Preload surface: `preload.js:113-123` (`purchases.*`), `:196-199` (`importData.pickFile/previewTP/commitTP`), `:172-184` (`excise.*`), `:98-111` (`inventory.*`).

## 5. Purchase Lifecycle — `services/commercial/PurchaseService.js`

States: `draft | confirmed | paid | cancelled` (`:18`; schema CHECK `schema.js:246`).

- **`confirmPurchase` (`:61-98`)** — `cancelled` → `alreadyCancelled` (`:64-66`); non-draft → `invalidStateTransition` (`:67-69`); zero items → `PURCHASE_NO_ITEMS` (`:72-74`); **validate-all-then-mutate** (`:77-83`); per stock-linked item → `stockService.addToStore` with `referenceType:'purchase'`, `referenceId`, `purchaseItemId` (`:85-93`); `status='confirmed'` (`:95`). All inside caller's transaction.
- **`cancelConfirmedPurchase` (`:102-146`)** — only `confirmed` (`:108-110`); loads movements by `purchase_item_id` (`:112-115`); **pre-validates** already-reversed (`:118-125`) and insufficient store stock (`:126-132`); `reversalService.reverseMovement` per movement (`:135-141`); `status='cancelled'` (`:143`).
- **`deletePurchase` (`:149-163`)** — draft only (`:152-158`); cascades items (`schema.js:270`).

## 6. Stock Posting — `services/stock/StockService.js`

- `addToStore` (`:167-209`): `store_stock += qty` (`:182`) + `movement_type='in'` (`:192`), `reason='purchase'` (`:197`). **Never touches `counter_stock`/`current_stock`** — matches "purchases only ever move store_stock" (`Purchases.jsx:631` comment).
- `consumeFromStore` (`:257-310`): insufficient check (`:273`), `store_stock -=` (`:278`), `'out'` movement (`:292`).
- `issueToCounter` (`:312-358`) / `returnToStore` (`:360-406`): store↔counter transfers.
- `adjustStock` (`:408-464`): `'adjustment'` movement (`:448`).
- `_insertMovement` (`:34-75`): writes `purchase_item_id`, `reason`, `created_at` localtime (`:61`).
- `_inTransaction` (`:77-97`): nested-aware via `db._inTx`.

## 7. Reversal — `services/commercial/ReversalService.js`

`reverseMovement` (`:15-94`): not-found (`:18`); `is_reversal` → `CANNOT_REVERSE_REVERSAL` (`:19-21`); already-reversed check (`:23-27`); `reversal_group_id = rev-<uuid>` (`:33`); `'out'` → restore counter (bill) or store (`:36-50`); `'in'` → `consumeFromStore` (`:51-61`); `issue_to_counter` → `returnToStore` (`:62-69`); `return_to_store` → `issueToCounter` (`:70-77`); `adjustment` → `CANNOT_REVERSE_ADJUSTMENT` (`:78-80`); marks **original** `is_reversal=1` + `related_movement_id` + `reversal_group_id` (`:82-85`).

## 8. TP Import Chain

Pipeline: `pickFile` → `previewTP` (read-only) → reconcile modal → `commitTP` → **drafts** → user confirms → stock posts.

- **`import.js`**: `import:pickFile` (`:66-77`, filters xls/xlsx/html `:68`); `import:previewTP` (`:83-99`) — parse → group → load suppliers/items/existingPurchases → `enrichTpPreview`; comment `:80-82` "Nothing is written"; `import:commitTP` (`:105-114`) → `commitTpPurchases` + `saveDb`.
- **`tpParser.js`**: 27 `TP_COLUMNS` (`:7-14`); `parseSize` "200 ML (24)" → `bottle_size_ml`/`case_size` (`:41-50`); `parseTpHtml` (`:52-88`) — licensee (`:56`), `<td>` cells (`:58`), header skip (`:61-64`), row build (`:67-76`); `parseTpFile` HTML-table guard (`:90-97`); `groupIntoPurchases` keyed by `auto_tp_no` (`:100-143`), `quantity = total_bot_qty ?? qty_bottles` (`:133`), line `tp_no = auto_tp_no` (`:139`).
- **`tpPreview.js`**: `matchSupplier` scm→name (`:10-20`); `matchItem` scm→name (`:22-37`); `itemNameCandidates` for ambiguity (`:41-46`); `classifyLine` precedence `missing_data > ambiguous > size_mismatch > matched > new` (`:49,:52-74`), scm match authoritative (`:50`); `findDuplicatePurchase` = tp+date+supplier-identity (`:80-92`), no-TP fingerprint fallback (`:93-98`); `enrichTpPreview` summary counts (`:108-159`).
- **`tpCommit.js`**: header `:4-6` — "NEVER touches stock: drafts only; stock moves at confirmPurchase"; `BEGIN` (`:45`); skip (`:48-51`); supplier reuse within commit (`:44,:54-56,:64`); `create_supplier` (`:58-65`); **qty>0 enforced backend-side** (`:72-77`); `total = Σ qty·(rate||mrp)` (`:78`); duplicate check (`:83-98`); INSERT `status='draft'`, `notes='TP import <tp>'`, `invoice_number=tp_number=auto_tp_no`, `invoice_date=tp_date` (`:100-114`); line precedence `create_new > inventory_item_id > match.id` (`:124-143`) — `create_new` INSERTs `inventory_items` `is_liquor=1 unit='bottles'` (`:135-139`); `purchase_items` INSERT `rate=l.rate||l.mrp`, `unit='bottles'`, `tp_no` (`:144-155`); `COMMIT`/`ROLLBACK` (`:159/:161`).

Frontend reconcile UI: summary chips (`Purchases.jsx:706-720`), per-TP supplier resolution + skip (`:722-756`), per-line Match/Rematch/Use-match/Create-new/Skip (`:795-821`), commit gated on `tpUnresolved===0` (`:695-697`), duplicate-TP notice modal (`:920-940`).

---

## 9. Schema & Migrations — `database/schema.js`, `database/db.js`

**`purchases` (`schema.js:235-266`):** `supplier_id`, `invoice_number`, `tp_number`, `tp_date`, `invoice_date`, `due_date`, `subtotal`, `tax_amount`, `total_amount`, `status CHECK(draft|confirmed|paid|cancelled)` (`:246`), `notes`, `manual_tp_no`, `received_date`, `inward_no`, `inward_date`, `paid_amount`, `discount_amount`, `tcs_percent`, `extra_charges`, transporter×8 (`:256-263`). **Absent:** `freight`, `stamp_duty`, `balance`, `final_payable`, `bill_type`, `excise_exempt` (added by migration, not base schema).

**`purchase_items` (`:268-283`):** `purchase_id` (CASCADE `:270`), `inventory_item_id`, `item_name`, `quantity`, `unit`, `rate`, `tax_percent`, `total_amount`, `tp_no`, `qty_cases`, `batch_no`, `mfg_month`, `mrp`.

**`suppliers` (`:225-233`):** `name`, `address`, `gstin`, `scm_party_code`, `district`.
**`inventory_items` (`:180-206`):** `current_stock`, `store_stock`, `counter_stock`, `unit`, `cost_per_unit`, `is_liquor`, `bottle_size_ml`, `barcode`, `excise_class`, `origin`, `case_size`, `mrp`, `abv_percent`, `scm_item_code`, `purchase_unit`, `consumption_unit`, `conversion_qty`.
**`stock_movements` (`:208-223`):** `movement_type CHECK(in|out|adjustment|issue_to_counter|return_to_store)` (`:211`), `purchase_item_id` (`:215`), `reason` (`:216`), `is_reversal`/`related_movement_id`/`reversal_group_id` (`:217-219`).
**`menu_items` (`:34-47`):** `price` (`:39`), `inventory_item_id` (`:41`), `peg_size_ml` (`:42`) — source for Menu Price lookup.
**`settings` (`:285-289`):** key/value — host for any future backdate/rounding setting.

**Migrations:** v18 `phase5_purchase_migrations.js` — `cancelled` status + `stock_movements.purchase_item_id`. v21 `db.js:575-628` — `inventory_items.abv_percent`/`scm_item_code`, `suppliers.scm_party_code`/`district`, `purchases` manual_tp_no/received_date/inward_no/inward_date/paid_amount/discount_amount/tcs_percent/extra_charges/transporter×8, `purchase_items` tp_no/qty_cases/batch_no/mfg_month/mrp. v28 `phase8_excise_exempt_migrations.js` — `purchases.excise_exempt` (additive, idempotent, historical rows stay excise-visible). Order: `db.js:539-540`, `:825-827`.

## 10. Excise Integration — `services/excise/ExciseReportService.js`

Excise is **derived from `stock_movements`**, not written at purchase time — the PPT's "Excise add" maps to "movement visible to the register".

- Dataset query (`:218-234`): movements JOIN `purchases` on `reference_type='purchase'` (`:230`), liquor items only (`:232`), pulls `tp_number`/`invoice_number`/`tp_date`/`excise_exempt`/`supplier_name`.
- Reversal pairs excluded **both ways** (`:211-215`, `:240-243`) — cancelled purchases vanish entirely (comment `:10`).
- `'in'` → `kind='receipt'`; `exempt = purchase && excise_exempt===1` (`:245-247`).
- `bucketsForRange` (`:296-337`): exempt → `exemptIn` bucket, skipped from receipts (`:304-305`); receipts collect TP + `purchase_details` (`:306-314`); `closingAt` derived (`:285-294`).
- Comment `:12-13`: "excise_exempt purchases stay out of receipt/TP buckets but remain in stock (they merge into opening/closing)" — **exactly the PPT's "no TP → Stock only" rule**.
- Reports: daily `:343`, chatai `:391`, monthly `:441`, litre `:470`, FLR-4 `:506`; IPC `excise.js`; preload `:172-184`.

## 11. TP / Excise Gate — verified semantics

- `hasLiquorLines` = any line whose item `is_liquor` (`Purchases.jsx:227-230`).
- `handleSave` TP gate (`:274-276`): liquor lines + `!excise_exempt` + no `tp_number` → **block** "TP No is required…".
- `openConfirmPurchase` (`:311-334`): `excise_exempt` → confirm directly; `tp_number` present → confirm; else `getById` + liquor check → TP-prompt modal (`:655-681`) → `confirmWithTp` (`:336-353`) = `updateTp` then `confirmPurchase`.
- `updateTp` clears `excise_exempt` when a TP is supplied (`purchases.js:271-273`) — a DIRECT purchase regains excise visibility.
- List badges: `TP` chip (`:493`), `DIRECT` chip for exempt (`:497-499`); view modal shows "DIRECT — no excise" (`:624`).

## 12. Consolidated Gap Matrix

| # | Spec item | Verdict | Layer | Evidence |
|---|---|---|---|---|
| 1 | Single-screen entry (not modal) | MISSING | FE | `Purchases.jsx:525` modal |
| 2 | Dealer search typeahead | PARTIAL | FE | `PurchaseHeader.jsx:21-28` select only |
| 3 | Auto bill number | MISSING | BE | No purchase sequence; `bill_sequences` sales-only |
| 4 | Backdate permission | MISSING | BE+FE | No setting; date free (`PurchaseHeader.jsx:47`) |
| 5 | Reference/Remark input | PARTIAL | FE | `notes` in state/payload, no input (`Purchases.jsx:40,:278`) |
| 6 | Bill type | MISSING | BE+FE | No column |
| 7 | Header lock after dealer | MISSING | FE | No lock state |
| 8 | Total-price→unit-rate entry | CONFLICT | FE | Unit rate input (`PurchaseStockEntry.jsx:203-204`) |
| 9 | Menu price display | MISSING | FE | Derivable via `menu:getItems`/`mrp` |
| 10 | Programmed focus chain | PARTIAL | FE | DOM order only |
| 11 | Duplicate line merge/warn | MISSING | FE | `addLine` appends (`Purchases.jsx:198-205`) |
| 12 | Mini-grid # / Menu / TP / Stock✓ / Excise✓ cols | MISSING | FE | `PurchaseItemsGrid.jsx:31-40` |
| 13 | Total Qty / item+stock+excise counts | MISSING | FE | Not computed |
| 14 | Freight ₹ / Stamp Duty ₹ | MISSING | BE+FE | `extra_charges` only (`schema.js:255`) |
| 15 | TCS as ₹ | PARTIAL | FE | `tcs_percent` is % (`PurchaseSummary.jsx:33`) |
| 16 | Balance / Final payable | MISSING | BE+FE | `PurchaseSummary.jsx:8` comment |
| 17 | Next/Prev/Close bill | MISSING | FE | No nav |
| 18 | Edit purchase (lines/header) | MISSING | BE+FE | TP edit only (`Purchases.jsx:355-367`) |
| 19 | TP→Stock+Excise / no-TP→Stock | **EXISTS** | BE | `excise_exempt` + gate (`Purchases.jsx:274-276`; `ExciseReportService.js:245-247,304-305`) |
| 20 | Atomic save (header+items+stock) | **EXISTS** | BE | `purchases.js:138-213` + `PurchaseService.js:61-98` |
| 21 | Store-only stock posting | **EXISTS** | BE | `StockService.js:167-209` |
| 22 | Cancel → reversal movements | **EXISTS** | BE | `PurchaseService.js:102-146` + `ReversalService.js` |
| 23 | TP import + reconcile + dup-guard | **EXISTS** | BE+FE | `import.js:83-114`, `tpPreview.js`, `tpCommit.js`, `Purchases.jsx:684-940` |
| 24 | Draft/Confirmed/Paid/Cancelled | **EXISTS** | BE | `schema.js:246`, `PurchaseService.js:18` |

## 13. Verdict

- **Backend is production-ready** for the spec's lifecycle: atomic create+confirm, store-only posting, reversal-on-cancel, TP-gated excise via `excise_exempt`, and a movement-derived excise register all verified.
- **Frontend is the gap:** the spec wants a persistent keyboard-first screen; today it's a modal over a list. All "missing" UI items (header lock, focus chain, total→unit entry, menu price, mini-grid ticks, totals, bill nav) are frontend-only and need **no schema change**.
- **Optional backend additions** (only if client insists on stored values): `freight`/`stamp_duty`/`balance`/`final_payable` columns, a purchase-number sequence, a `purchases:update` IPC for draft editing, and a `settings` flag for backdate permission.

*Audit-only. No code, schema, or data was modified.*