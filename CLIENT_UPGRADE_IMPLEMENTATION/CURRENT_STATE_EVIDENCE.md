# CURRENT STATE EVIDENCE — Client Upgrade Audit

Audit date: 2026-09-17. Branch: `client-upgrade`. Baseline: `npx vitest run` → 190 passed / 10 pre-existing failures.

Every claim below was verified against the current source. Statuses: COMPLETE / PARTIAL / MISSING / DEFECTIVE / UNKNOWN.

## 1. POS / Tables

| Feature | Existing Evidence | Current Status | Missing/Defective | Recommended Action |
|---|---|---|---|---|
| Table/floor/area management | `electron/ipc/tables.js` — `tables:getAll/add/update/delete/setStatus/forceReset/getFloors`; `tables` table has `floor_name`, `status` CHECK(available/occupied/billing/reserved) (`schema.js:46-53`) | COMPLETE | — | None |
| List/Tiles view | `TablesPOS.jsx:111` `viewMode` state persisted | COMPLETE | — | None |
| Table item count / running amount | `TablesPOS.jsx` cart store + `activeCartTables`; table cards show totals | COMPLETE | — | None |
| Takeaway / delivery / order_type | `orders.order_type` CHECK('dine_in','takeaway','delivery') (`schema.js:60`, migration 19 `db.js:543`); `orders:create` validates order_type (`orders.js:9`); `TablesPOS.jsx:128` `quickBill` state; `orders:getActiveQuickBill` (`orders.js:295`) | COMPLETE | — | None |
| Customer name / phone / delivery address | `orders` columns (migration 19); `orders:updateCustomer` (`orders.js:328`); `TablesPOS.jsx` `customerForm` + `showCustomerModal` | COMPLETE | — | None |
| Quick bill | `TablesPOS.jsx:127-129` quickBill/quickOrders; table-less orders `table_id IS NULL` (`orders.js:50-56`, `BillingTransactionService.js:50`) | COMPLETE | — | None |
| Editable rate | `orders:updateItem` (`orders.js:232`) updates `quantity` + `notes` only — no `unit_price` | MISSING | No IPC/UI path to edit line rate | Add `unit_price` to `orders:updateItem` + UI affordance |
| Keyboard-friendly entry | Barcode scanner path (`TablesPOS.jsx:182` `scannerActive`, `menu_items.barcode` migration 7) | COMPLETE | — | None |
| Brand / size-variation selection | `variationModal` (`TablesPOS.jsx:132`) groups menu items by brand family; `peg_size_ml` on `menu_items` (migration 3) | COMPLETE | — | None |
| Liquor sizes 30/60/90/180 ml | Data-driven via `menu_items.peg_size_ml` — any ml value supported, not hardcoded | COMPLETE | — | None |
| Live stock "N LEFT" | `getVariationStockLeft` (`TablesPOS.jsx:34-44`) — pegs-left from `counter_stock * bottle_ml / peg_ml` | COMPLETE | — | None |
| Add Customer | `orders:updateCustomer` + customer modal | COMPLETE | — | None |
| Discount | `discountType`/`discountValue` (`TablesPOS.jsx:121`); `bills.discount_type/value/amount` | COMPLETE | — | None |
| Tax | `food_gst_percent`/`liquor_gst_percent` settings; `bills.food_gst_*`, `liquor_excise_*` (migration 4) | PARTIAL | Flat rates only; no CGST/SGST split; no tax profiles | See §5 |
| Payment mode | cash/card/upi/khata — `paymentMethod` state, `bills.payment_method`, `PaymentService` | COMPLETE | — | None |
| KOT action | `kot:create` (`kot.js:6`) from `TablesPOS.jsx:996` | COMPLETE | — | None |
| eBill action | WhatsApp eBill on payment (`TablesPOS.jsx:1223-1239`) | COMPLETE | — | None |
| Print action | `billing:printBill` + thermal pipeline (`billing.js:86-190`); `billing:getPrinters/testPrint` | COMPLETE | — | None |
| Cancel Order | `orders:cancel` (`orders.js:265`); `TablesPOS.jsx:655` | COMPLETE | — | None |

## 2. KOT / Bar / Unified Workflow

| Feature | Existing Evidence | Current Status | Missing/Defective | Recommended Action |
|---|---|---|---|---|
| KOT creation + handlers | `kot.js`: `kot:create/getAll/updateStatus/getPendingCount` | COMPLETE | — | None |
| Bar order handlers | `bar.js`: `bar:create/getAll/updateStatus/getPendingCount/getBartenders` | COMPLETE | — | None |
| Status transitions | `kot:updateStatus` → delivered marks items done (`kot.js:127-144`); bar → served | COMPLETE | — | None |
| Kitchen / Bar screens | `KitchenOrders.jsx`, `BarOrders.jsx` — paid-bill history views via `billing:getKitchenHistory/getBarHistory` | COMPLETE | — | None |
| Unified Kitchen+Bar+History | `ServiceBoard.jsx` — live KOT+bar tickets (`kot:getAll`,`bar:getAll`) + history tab merging both histories | COMPLETE | — | None |
| Stock consumption | Explicitly NOT consumed: `kot.js:35-39`, `bar.js:45-46,135-137` — consumption only via `billing:generateBill → StockConsumptionService → StockService` | COMPLETE | — | None (correct per contract) |

## 3. UPI QR / eBill

| Feature | Existing Evidence | Current Status | Missing/Defective | Recommended Action |
|---|---|---|---|---|
| UPI settings | `Settings.jsx:156-160` — `upi_id`, `upi_payee_name` | COMPLETE | — | None |
| QR generation | `qrcode@1.5.4` dependency; `billing.js:135-148` + `:427` — `upi://pay?pa=…&pn=…&am=…` offline QR on receipt when `payment_method='upi'`; best-effort, never blocks print | COMPLETE | — | None |
| eBill | WhatsApp bill share (`TablesPOS.jsx:1223`) | COMPLETE | — | None |

## 4. Customer / Permit Holder

| Feature | Existing Evidence | Current Status | Missing/Defective | Recommended Action |
|---|---|---|---|---|
| customers table | None — `schema.js`/`db.js` have no `customers` table | MISSING | Customer identity is a free-text `khata_customer_name` on `bills` | Add `customers` table (name/phone/address/permit fields) — small migration |
| Khata customer | `bills.khata_customer_name`; `billing:getKhataSummary` groups by name (`billing.js:787`); `Khata.jsx` customer list | PARTIAL | No phone/address/history entity behind the name | Link khata to customers table |
| Customer on order | `orders.customer_name/phone/delivery_address` | COMPLETE | — | None |
| Permit fields | None anywhere | MISSING | No permit_number/permit_holder flag | Add nullable columns; regulatory semantics = CLIENT INPUT |

## 5. Tax

| Feature | Existing Evidence | Current Status | Missing/Defective | Recommended Action |
|---|---|---|---|---|
| Sales tax | `settings.food_gst_percent` (5), `liquor_gst_percent` (28); `bills.food_gst_percent/amount`, `liquor_excise_percent/amount` | PARTIAL | Single flat rate per class; no CGST/SGST/IGST components; no per-item/category profile | Configurable tax-profile table (name + component rows) mapped to categories |
| Purchase tax | `purchase_items.tax_percent`, `purchases.tax_amount` | PARTIAL | Flat percent per line | Reuse same profile system |
| Tax in reports | `reports.js` queries use bill tax columns | COMPLETE | — | Extend when profiles land |

## 6. Excise (STEP 9 verification)

| Feature | Existing Evidence | Current Status | Missing/Defective | Recommended Action |
|---|---|---|---|---|
| Migration 20 | `db.js:557-570` — `excise_class`, `origin`, `stock_movements.reason`; `schema.js` updated | COMPLETE | — | None |
| FL-3A daily register | `excise.js:getDailyRegisterData` | **DEFECTIVE** | File was reverted to pre-STEP-9 by an earlier `git restore`: sales-by-size joins `stock_movements.reference_type='bar_order'` (`excise.js:209`) — Phase 6 removed bar_order movements → **sales always 0**; `sold_today` counts ALL 'out' movements incl. adjustments; `purchased_today` counts reversal 'in' restores; no bulk-liters column; no `excise_address` in meta | Rebuild sales from `bill_items ⋈ bills (is_voided=0)`; filter `reference_type` + `is_reversal`; add bulk liters + address |
| FL-3 Chatai | UI tab + preload `excise:getChatai` exist; **handler missing in excise.js** | **DEFECTIVE** | IPC invoked but never registered → renderer gets "no handler" error | Implement `getChatai` + `exportChataiPDF` |
| FLR-4 | UI tab + preload `excise:getFLR4` exist; **handler missing** | **DEFECTIVE** | Same as above | Implement `getFLR4` + `exportFLR4PDF` |
| Sales = billed sales only | `bills.is_voided=1` set by `cancelBill` (`BillingTransactionService.js:347`); khata bills unpaid but legitimately sold | DEFECTIVE | Current query can't distinguish — returns 0 | `COALESCE(b.is_voided,0)=0` filter; unpaid-khata counts as sale (stock left counter) |
| IPC/preload/UI | preload `:163-172` exposes 9 channels; UI calls all 9 | PARTIAL | 4 channels unregistered | Register missing handlers |
| `excise_address` setting | Not in defaults (`db.js:1019-1045`) | MISSING | Header can't show address | Add default + meta + Settings field |

## 7. TP / Purchase (STEP 10 verification)

| Feature | Existing Evidence | Current Status | Missing/Defective | Recommended Action |
|---|---|---|---|---|
| Migration 21 fields | `db.js:572-630` — all 26 columns verified present | COMPLETE | — | None |
| IPC flow | `purchases.js` — `addSupplier` (scm_party_code/district), `create` (16 header + 5 line fields) | COMPLETE | — | None |
| UI flow | `Purchases.jsx` — TP/Inward section, transporter block, per-line TP row, supplier SCM fields, view modal | COMPLETE | — | None |
| TPDetails.xls | File does NOT exist in repo or parent dir | UNKNOWN | Cannot determine format/columns | CLIENT INPUT — need the actual file; manual TP entry already works |

## 8. Reports / Analytics

| Feature | Existing Evidence | Current Status | Missing/Defective | Recommended Action |
|---|---|---|---|---|
| Reports IPC | `reports.js` — dashboard, salesByDate, paymentMethods, topProducts, categoryRevenue, inventoryValue, exportCSV, liquorMargin, endOfDay | COMPLETE | — | None |
| Reports UI | `Reports.jsx` + `Dashboard.jsx` (separate) | COMPLETE | — | None |

## 9. Recipe / Kitchen Stock

| Feature | Existing Evidence | Current Status | Missing/Defective | Recommended Action |
|---|---|---|---|---|
| Recipes/BOM | None — no recipe tables, no ingredient mapping | MISSING | By design — client hasn't supplied rules | Defer; integration point = `StockConsumptionService.consumeForBillItem` |
| Kitchen stock | `KitchenStock.jsx` — raw-material inventory via `inventory.getAll('kitchen')` | COMPLETE | — | None |
