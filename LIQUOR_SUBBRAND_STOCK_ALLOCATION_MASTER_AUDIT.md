# LIQUOR SUB-BRAND STOCK ALLOCATION — MASTER READ-ONLY FORENSIC AUDIT

**Scope:** HotelBarDost, `client-upgrade` branch @ `a048dbc`, audited against live `hotel-deepali` DB (schema v49).
**Mode:** Read-only. No code, schema, data, or UI was modified.
**Goal:** One customer-facing brand ("Royal Stag") backed by multiple underlying excise SKUs ("Royal Stag 1"/SCM-A, "Royal Stag 2"/SCM-B) with automatic source failover on sale — without collapsing any excise/stock/purchase identity.

---

## 1. EXECUTIVE SUMMARY

The codebase is **already layered correctly for this feature**: the *customer-facing* layer (`menu_items`) is fully separate from the *excise/inventory* layer (`inventory_items`). Every sale, movement, purchase receipt, and excise register row already carries `inventory_item_id` — the true source SKU — end to end. What does **not** exist today is a many-to-one link: one sellable menu row maps to exactly one inventory SKU, and `StockConsumptionService` consumes only that one row, allowing it to go negative rather than failing over.

**Verdict:** feasible with a small, additive change — a **source-group** layer that resolves the concrete `inventory_item_id` at bill time, inside the existing transaction. No excise, reporting, or reversal machinery needs rework. The heaviest risk is policy (which SKU wins, price divergence, negative stock on last source), not plumbing.

**Live evidence the scenario already exists in Deepali's data:**
- `Blenders Pride 180ml` — two identical-name SKUs (ids 315, 525)
- `Blenders Reserve 180ml` — ids 316, 526
- Same-brand/same-size pairs: `Royal Stag` (id 1) + `Royal Stag 750ml` (id 223); `Oaken Glow` 53 + `Oaken Glow 750ml` 246; `Rockford Classic` 59 + `Rockford Classic 750ml` 236
- No `scm_item_code` is shared between two items — SCM codes are unique per SKU today.

---

## 2. CURRENT INVENTORY ARCHITECTURE

| Concept | Entity | Column(s) |
|---|---|---|
| Physical inventory SKU | `inventory_items` | id, name, category |
| Stock balance | `inventory_items` | `store_stock`, `counter_stock`, `current_stock` (always = store+counter, synced by `StockService._syncCurrentStock`) |
| Bottle size | `inventory_items.bottle_size_ml` | physical pack size |
| SCM code | `inventory_items.scm_item_code` | per SKU |
| Excise identity | `inventory_items.excise_class`, `origin` | section + IM/IMP |
| MRP | `inventory_items.mrp` + `menu_item_prices(tier='mrp')` | wholesale rate |
| Stock event | `stock_movements` | `inventory_item_id`, type in/out/adjustment/issue_to_counter/return_to_store/opening_pour, `quantity` (bottle-fraction for pegs), `reference_type/id`, `bill_item_id`, `purchase_item_id`, reversal linkage (`is_reversal`, `related_movement_id`, `reversal_group_id`), `reason` |
| Customer-facing product | `menu_items` | name, price, `category_id`, `inventory_item_id` (nullable FK), `peg_size_ml` (NULL = sealed bottle row), `is_available` |
| Sale line (pre-bill) | `order_items` | `menu_item_id`, name snapshot, qty, unit_price |
| Sale line (fiscal) | `bill_items` | `menu_item_id`, **`inventory_item_id`**, name snapshot, qty, unit_price, `peg_size_ml`, `bottle_size_ml`, `consumed_quantity`, `consumption_movement_id` |
| Purchase line | `purchase_items` | `inventory_item_id`, item_name snapshot, qty, rate, `tp_no`, `batch_no`, `mrp` |

**Entity mapping answers:** A=`menu_items`, B=`inventory_items`, C=`inventory_items.excise_class+origin+scm_item_code`, D=`inventory_items.category` (family) + name-derived brand, E=SKU (`inventory_items` row = brand×size), F=`scm_item_code`, G=three bucket columns, H=`bill_items`, I=`stock_movements`.

---

## 3. CURRENT LIQUOR ARCHITECTURE

- One `inventory_items` row = one physical SKU (brand + bottle size + SCM + excise class + origin + cost + MRP + commission).
- `menu_items` rows point at it: the **sealed row** (`peg_size_ml IS NULL`) sells whole bottles; **peg rows** (`peg_size_ml = 30/60/90/…`) pour fractions.
- Brand display is *derived, not stored*: `posUtils.cleanName()` strips `(\d+ml)`, `SEAL/PK/PARCEL`, and beer strength words, and `groupByBrand()` folds all rows sharing a key into one tile/board row. "Royal Stag 750ml" and "Royal Stag 180ml" already merge into one **Royal Stag** group.
- A numeric sub-brand token (`Royal Stag 1` / `Royal Stag 2`) is **NOT stripped** — it produces two brand groups today.
- `menu:getItems` joins each menu row to its SKU: `bottle_name`, `bottle_display_name`, `bottle_size_ml`, `counter_stock`, `is_liquor`, `liquor_family`, `excise_class`.

**Can two same-brand/same-size SKUs coexist?** Yes — proven live (Blenders Pride 180 ×2). They are distinguished only by `id` and (when set) `scm_item_code`. In POS they currently produce **two tiles** (different names) or **colliding chips** (identical names) — see §15.

---

## 4. CURRENT MENU ARCHITECTURE

- `menu_items` = sellable row. Price lives here (`menu_items.price`) plus tier overrides in `menu_item_prices` (`mrp`, `plus5`, `plus10` — wholesale/permit-holder pricing).
- `menu:addItem`/`updateItem` carry `inventory_item_id` + `peg_size_ml`; `menu:relinkItems` bulk-repoints a brand's peg rows to a different bottle SKU.
- `menu:calculatePrice` derives peg price from `cost_per_unit`/`commission` with a proportional fallback on the sealed row's price.
- Identity for sale: the frontend sends `menu_item_id`, `inventory_item_id`, `peg_size_ml`, `bottle_size_ml` per cart line — the SKU is chosen at **click time**, not bill time.

## 5. CURRENT STOCK CONSUMPTION FLOW

`billing:generateBill` → `BillingTransactionService.generateBill` (one `BEGIN…COMMIT`):
1. resolve/create order, `_replaceOrderItems` (order_items = cart echo)
2. server-side totals via `TaxService` (never trusts frontend)
3. `BillService.createBill` → bill row (+ bill_number allocation)
4. per item: `BillItemSnapshotService.createSnapshot` → `bill_items` row **with `inventory_item_id` + peg/bottle ml**
5. `StockConsumptionService.consumeForBillItem(billItemId)`:
   - food w/ recipe → `RecipeService.consumeForMenuItem` (store stock, SAVEPOINT)
   - liquor → `_calculateConsumedQuantity` → `(qty × peg_ml) / bottle_size_ml` → `StockService.consumeFromCounter` → `counter_stock −= qty` + `out` movement + `_syncCurrentStock`
   - kitchen-linked non-recipe → `consumeFromStore`
6. order → `billed`; table → `billing`.

**Note (branch-specific):** on `client-upgrade`, `_calculateConsumedQuantity` throws `invalidPeg` when `peg_size_ml` is null — sealed-bottle liquor rows therefore skip consumption (logged `stockError`, bill completes). `prince-bar`/`hotel-deepali` lineage has the whole-unit path (`!peg → return quantity`). If this feature lands here, sealed bottles need that path back.

## 6. CURRENT TP / SCM FLOW

- `tpParser` → `tpPreview.enrichTpPreview` → operator review → `tpCommit` → `purchases` + `purchase_items` + `StockService.addToStore` (`in` movement, `reference_type='purchase'`, `purchase_item_id` set).
- **Item matching (`matchItem`):** `scm_item_code` exact match is authoritative → falls back to exact normalized `name`. `itemNameCandidates` returns ALL items sharing the name → `classifyLine` marks `ambiguous` (operator must pick) when >1 share a name; `size_mismatch` when the matched item's `bottle_size_ml` differs from the TP line; `new` → creates a fresh SKU.
- RS1/RS2 with distinct SCM codes already coexist perfectly in TP import: each line matches by SCM. Same-name lines without SCM become `ambiguous` — correct, not destructive.
- Duplicate-purchase guard: `tp_number + tp_date + supplier` (+ digits-suffix soft warning).

## 7. CURRENT EXCISE FLOW

`ExciseReportService` builds one dataset: all liquor `inventory_items` × their `stock_movements`, then annotates (reversal-pair exclusion, exempt/NTP pool attribution, kind tagging). All registers — FL-3A daily, FL-3 chatai, month-wise, FLR-4, SCM upload file — are **per-inventory-item**. Peg sales print as fractional/whole-bottle equivalents under the **source bottle's size column** (`bill_peg_size_ml` join). SCM file uses `scm_item_code` + `scm_code_map` verbatim labels; items missing codes surface in `missing[]`.

**Consequence:** excise identity is 100% SKU-level today. Consolidating the *menu layer* cannot corrupt excise **as long as `bill_items.inventory_item_id` (and the movement's `inventory_item_id`) record the SKU actually consumed**. Any design that snapshots the group instead of the SKU would break this — do not do that.

## 8. CURRENT BILLING FLOW

`menu_items` (display) → `order_items` (qty snapshot) → `bill_items` (fiscal snapshot incl. `inventory_item_id`, `peg_size_ml`, `bottle_size_ml`) → `payments`. Server recomputes totals; idempotency keys guard re-submits; `ledger` flag routes alt-register bills to exempt-pool attribution. Cancellation (`cancelBill`) pre-validates every `consumption_movement_id` exists, then reverses each movement via `ReversalService` in one transaction; paid bills can't cancel.

---

## 9. RS1/RS2 SCENARIO — CURRENT BEHAVIOR

Setup: `Royal Stag 1` (SCM-A, 750ml, store 5 / counter 2) and `Royal Stag 2` (SCM-B, 750ml, store 8 / counter 0), each with sealed + peg menu rows.

- **POS**: two brand tiles (names differ by the trailing digit) — "Royal Stag 1" and "Royal Stag 2". If renamed identically they'd merge into one group but chips for the same ml would collide; the board/tile de-dup keeps the priced/in-stock source and hides the other — meaning whichever chip wins decides the SKU; no failover, second SKU unreachable or ambiguous.
- **Sale on RS1 60ml peg**: `bill_items.inventory_item_id = RS1` → `consumeFromCounter(RS1, 0.08)` → counter 2 → 1.92 → movement(out, 0.08) on RS1 → excise books 60ml under SCM-A's 750 column.
- **RS1 counter hits 0**: next sale still deducts RS1 → `allowNegative: true` → **counter goes negative**, no fallback to RS2. Bill always completes.
- **Result**: failover does not exist; the "which SKU" decision is frozen at the menu row the user clicked.

## 10. MULTI-SOURCE STOCK FEASIBILITY

High. The single choke point is `BillingTransactionService.generateBill`'s per-item loop: it snapshots `item.inventory_item_id` then calls `consumeForBillItem`. Inserting a **source resolver** between cart and snapshot ("this menu row's (brand,size) group → eligible SKUs ordered by policy → first with `counter_stock ≥ needed`, else next, else last-resort negative") requires **zero changes** to StockService, movements, excise, reversal, or reporting — they all already honor whatever `inventory_item_id` lands on the bill item.

## 11. SOURCE ALLOCATION ANALYSIS

Candidate policies vs. what the data model supports:

| Policy | Supported by existing data? |
|---|---|
| Lowest SKU id (proxy FIFO — earliest registered first) | ✅ free, deterministic |
| Explicit owner-defined priority | ⚠️ needs one column (`source_priority`) |
| FIFO by oldest receipt | ⚠️ derivable from movement history but fragile after adjustments |
| Highest counter stock | ✅ free, but churns sources constantly |
| Largest store+stock | ✅ free, same churn problem |

**Recommendation:** `source_priority` (integer, NULL = last / ordered by id) — explicit owner control, deterministic, auditable, and matches how the client thinks ("sell this batch first"). The de-facto default (id order) already approximates FIFO because SKUs are created in purchase order. **Business decision required:** confirm priority semantics and whether the last source may go negative.

## 12. PRICE CONFLICT ANALYSIS

Today price is on `menu_items` (per-SKU rows) — two SKUs can legally carry different prices. Under consolidation the menu row price must govern the sale regardless of which SKU pours (the customer agreed to that price). Cost variance between SKUs stays on `inventory_items.cost_per_unit` — margin reports already tolerate per-SKU cost. **Business decision:** if RS1 and RS2 have different MRPs for wholesale bills, which MRP applies to the consolidated row (recommend: the consolidated row carries its own `mrp` tier; per-SKU MRP remains purchase-side data).

## 13. SIZE / VARIANT ANALYSIS

Size lives on `inventory_items.bottle_size_ml` (physical) and `menu_items.peg_size_ml` (pour). Peg consumption is `(qty × peg_ml) / bottle_size_ml` — **the snapshot's `bottle_size_ml` is the source SKU's size**. A failover resolver must therefore key candidates by `bottle_size_ml` equal to the clicked variant's size — never let a 180ml SKU answer a 750ml sale (would over-deduct 4.16×). Fractional counter stock (e.g. 0.92 of a bottle) is first-class — `consumeFromCounter` handles REAL quantities; `autoReplenishCounter` tops up whole bottles post-sale.

## 14. BAR STOCK ANALYSIS

`BarStock.jsx` renders raw `inventory:getAll('liquor')` rows — one row per SKU, with per-row issue/adjust/pool actions, history modal, and the pour map (menu pegs draining each bottle). This is the **owner's source view and must stay per-SKU**. Consolidation belongs in POS, not here. Optional additive UX: a "group by brand" toggle aggregating same-brand+size rows (RS1+RS2 → "Royal Stag 750ml — 12") with expandable children; stock movement history stays per-SKU regardless.

## 15. POS / MENU ANALYSIS

- `groupByBrand` (name-derived) already produces one tile per brand when names clean identically; the trailing "1"/"2" currently splits it — so **sub-brands appear as duplicate tiles today**, and identical names produce colliding chips where the tile de-dup silently prefers the priced/in-stock source (hiding the other SKU entirely).
- Search is flat over `menu_items` names (+ `mlLadderSort` adjacency); typing "Royal Stag" surfaces all sub-brand rows; typing "Royal Stag 1" targets a specific SKU — acceptable to keep in admin surfaces but hide in POS.
- Barcode/short-code hits a single menu row — consolidation needs `menu:findByBarcode` to keep resolving to a concrete row whose group then resolves the SKU.
- Right-click tile menu (price override, add-peg, edit sizes) operates on menu rows — compatible with grouped SKUs if peg rows stay 1:1 with a (group,size) key rather than a single SKU.

## 16. BILL SNAPSHOT ANALYSIS

`bill_items` already snapshots `menu_item_id`, **`inventory_item_id` (the consumed SKU)**, name, qty, unit_price, `peg_size_ml`, `bottle_size_ml`, consumed qty + movement link. **Sufficient as-is** for source-level reporting and traceability — provided the resolver writes the *chosen* SKU, never the group. `scm_item_code` is not snapshotted but is reachable via `inventory_item_id` join (and SKUs are never merged), so excise history stays reconstructable.

## 17. REVERSAL ANALYSIS

Fully compatible. `cancelBill` → per-movement `ReversalService.reverseMovement` → restores `counter_stock` on `movement.inventory_item_id` — i.e., **returns stock to the exact SKU that was consumed**, with `is_reversal`/`related_movement_id`/`reversal_group_id` linkage, and excise excludes both sides. Purchase cancellation reverses `in` movements per `purchase_item_id`. No generic-brand stock can ever be touched because no generic-brand stock exists.

## 18. PURCHASE / TP ANALYSIS

TP import already distinguishes RS1 (SCM-A) vs RS2 (SCM-B) by `scm_item_code` first — consolidation at menu level does not touch TP matching, and new identical-name lines without SCM correctly degrade to `ambiguous` (operator picks). `capture_scm` backfills missing codes. **No TP changes required.** Risk: a TP line naming "Royal Stag" while both sub-SKUs share that normalized name → `ambiguous` (correct blocking behavior, operator picks the right SKU).

## 19. EXCISE TRACEABILITY ANALYSIS (P0)

Preserved by design **if** the resolver picks a concrete SKU before snapshot: bill_items + stock_movements + ExciseReportService all keep working per-SKU with zero changes. The failure mode to forbid: snapshotting anything except a real `inventory_items.id`, or writing movements under a synthetic group id — either would orphan SCM attribution. FL-3A/FL-3/FLR-4/SCM upload already render per-SKU rows (RS1 and RS2 appear as separate register lines — which is correct: excise sees sub-brands as distinct stock).

## 20. HISTORICAL DATA ANALYSIS

Zero impact. Grouping is a forward-only resolution rule; existing bill_items/movements/purchase history reference concrete SKU ids forever. Old reports replay from movements — identical before/after.

## 21. CONCURRENCY ANALYSIS

Single-process sql.js; `generateBill` wraps everything in one `BEGIN…COMMIT`; consumption runs inside SAVEPOINTs nested in that transaction. Two rapid sales serialize naturally — the second sale sees the first's committed-into-tx counter values, so `RS1 → RS2` failover can't double-allocate. The only exposure would be resolving the SKU *before* the transaction (e.g., in the renderer) — resolution must happen **inside** `generateBill`'s transaction.

## 22. NEGATIVE STOCK ANALYSIS

`allowNegative: true` on every billing path — a sale never blocks on stock. So "available" for failover is a **policy choice**, not a system constraint: options are `counter_stock ≥ needed`, `counter_stock > 0`, or `> needed` allowing open-bottle pours. Recommend: pick first source with `counter_stock ≥ needed`; if none, first with `counter_stock > 0`; if all ≤ 0, fall back to the top-priority source going negative (current behavior — bill must never fail). **Business decision required.**

## 23. REPORTING ANALYSIS

- Customer-facing (POS tiles, top-items, daily sales): safe to show consolidated brand (already name-grouped).
- Internal (excise registers, SCM file, purchase history, stock movements, bar stock, low-stock): must remain per-SKU — they are.
- Sales-by-item reports group by `item_name` — consolidated naming on menu rows naturally aggregates.
- **Business decision:** whether margin reports should split RS1/RS2 (different costs) or fold.

## 24. SECURITY / ADMIN ANALYSIS

Menu-structure edits are already role-gated (`owner|manager|admin` in POS; purchases owner/manager). Source-group management (assign SKU→group, set priority) is admin data — belongs next to Bar Stock edit modal or a dedicated "source mapping" UI; never on the counter. Display consolidation must be a display rule, not a rename of `inventory_items.name` (names feed excise register `brand_name`).

## 25. MIGRATION IMPACT

Minimum additive schema:
- `inventory_items.source_group_id INTEGER NULL` **or** a mapping table `inventory_source_groups(id, inventory_item_id, size_ml?, priority)` — one small migration (v50+).
- Optionally `menu_items.source_group_id` if the menu row should point at the group rather than one SKU.
- Nothing else required — no changes to bill_items, movements, purchases, excise.

## 26. BACKWARD COMPATIBILITY

Fully additive: items with NULL `source_group_id` resolve to themselves (today's behavior bit-for-bit). One-menu-item→one-SKU continues to work everywhere. The resolver is a no-op for ungrouped rows.

## 27. TEST GAP ANALYSIS

Existing suites cover billing, cancellation, payment/khata, purchases, excise replay, consumption math — all per-SKU. New matrix needed (per spec §26): 1/2/3 sources, first-available/exhausted/both-exhausted, mixed sizes, mixed SCM, price divergence, cancel+reverse returns to right SKU, purchase confirm/cancel per SKU, historical bills unchanged, rapid consecutive sales (serialized tx), insufficient-total→negative fallback, ungrouped items unaffected, search/barcode grouping, backup/restore + migration upgrade path.

## 28. MASTER AUDIT MATRIX

| LOCATION | CURRENT ENTITY | SOURCE IDENTITY | DISPLAY IDENTITY | SCM PRESERVED? | MULTI-SOURCE? | REQUIRED CHANGE | RISK |
|---|---|---|---|---|---|---|---|
| POS tiles | menu_items grouped by cleanName | per-SKU rows | brand tile | n/a | display-only today | group key → share brand (strip digit token or group table) | low |
| Menu browser search | flat menu_items | per row | per row | n/a | no | fold same-group rows | low |
| Size selector/chips | menu_items.peg_size_ml | per-SKU | size chips | n/a | no | chips keyed (group,size) | med |
| Cart | menu_item + inv id passed through | SKU picked at click | item name | yes (pass-through) | no | keep menu_item_id; resolve SKU later | med |
| Bill | bill_items | `inventory_item_id` | name snapshot | ✅ via join | — | none | — |
| Billing txn | BillingTransactionService | item.inventory_item_id | — | ✅ | **no (choke point)** | insert source resolver in tx | med |
| Stock consumption | StockConsumptionService→StockService | inv id → counter_stock | — | ✅ | no | resolver feeds `consumeFromCounter` | med |
| Bar Stock | raw inventory_items | per-SKU | per-SKU | ✅ | n/a | optional group toggle only | low |
| Purchases/TP | purchase_items.inv_item_id; match by SCM>name | per-SKU | per-SKU | ✅ | n/a | none | low |
| Stock movements | stock_movements.inv_item_id | per-SKU | — | ✅ | n/a | none | — |
| Excise (FL-3A/FL-3/FLR-4/SCM) | per inventory_items | per-SKU | per-SKU | ✅ | n/a | none — keep per-SKU | — |
| Reversal/cancel | movement.inv_item_id | exact SKU restored | — | ✅ | n/a | none | — |
| Reports (sales) | item_name grouped | SKU-hidden | grouped already | n/a | n/a | optional brand rollups | low |
| Backup/restore | whole DB file | — | — | ✅ | n/a | none | — |
| Master data | BarStock/MenuItems modals | per-SKU | per-SKU | ✅ | no | new group mgmt UI | med |

## 29. RECOMMENDED ARCHITECTURE — NO CODE

**Option B+C hybrid: "Parent display group over per-SKU menu rows, resolved at consume time."**

- `inventory_items` gains `source_group_id` (or a `inventory_source_groups` map table: group → SKU + `priority`). Identity columns (name, SCM, excise, size, stock) untouched.
- `menu_items` rows can either (a) keep pointing at a representative SKU *plus* carry `source_group_id`, or (b) point at the group with the group supplying SKUs — (a) is the lower-risk path since every existing query keeps working.
- **POS**: chips/tiles keyed (group, peg_ml/size) — one "Royal Stag" tile with one 60ml chip even when two SKUs back it.
- **Consume time** (`generateBill` tx): resolver expands group → candidate SKUs **same bottle_size_ml**, ordered by `priority` then id → first with `counter_stock ≥ needed` → else first positive → else top-priority (negative allowed, matches today) → **that SKU id is what gets snapshotted into `bill_items` and consumed**.
- **Price**: menu row's price is the sale price for any source; per-SKU cost stays for margin.
- **Bar Stock**: unchanged per-SKU owner view (+ optional aggregate fold).
- **Excise/movements/reversal/purchases**: untouched — everything keys off the concrete SKU.

## 30. BUSINESS DECISIONS REQUIRED

1. Allocation policy — recommended: explicit `priority` then id-order (FIFO-by-registration); confirm.
2. "Available" definition — recommend `counter_stock ≥ needed` → `>0` → last-resort negative; confirm whether dipping negative on the last source stays allowed.
3. Divergent prices across sub-SKUs — recommend menu row controls the charge; confirm MRP-tier handling for wholesale.
4. Stock-visibility on POS chips — show aggregate brand stock vs source stock.
5. Which flows consolidate: sealed bottles only, pegs only, or both.

## 31. BLOCKERS

- Numeric sub-brand tokens ("… 1"/"… 2") aren't stripped by `cleanName` — display grouping needs either naming convention or the group table (don't rename SKUs — names feed excise registers).
- Branch gap on `client-upgrade`: sealed (non-peg) liquor sales throw `invalidPeg` — whole-unit consumption path must exist before consolidated sealed-bottle sales deduct.
- Frontend currently sends `inventory_item_id` with the cart line — consolidation requires trusting menu_item→group resolution server-side, not the click-time SKU.

## 32. IMPLEMENTATION ORDER — FUTURE ONLY

1. Schema: `source_group` mapping + `priority` (v50).
2. Resolver inside `generateBill` (and `createBillFromOrder`) — unit-tested standalone.
3. POS display folding (group key) + chip de-dup by (group,size).
4. Bar Stock aggregate view + source mapping admin UI.
5. Restore sealed-bottle consumption on this branch (whole-unit path).
6. Backfill groups for existing same-brand/same-size SKUs (Blenders Pride etc.).
7. Test matrix §27 + excise replay diff (must be byte-identical pre/post for ungrouped items).

---

### CURRENT SYSTEM CAPABILITY
Menu↔inventory are already separate layers; bill_items, movements, purchases, excise are all per-SKU; TP matching already distinguishes SCM codes; reversals restore the exact SKU.

### WHAT ALREADY SUPPORTS THIS
- `bill_items.inventory_item_id` snapshot + `consumption_movement_id` link
- per-SKU stock buckets and movements; fractional peg math
- excise dataset entirely `inventory_item_id`-keyed; SCM codes per SKU
- TP `scm_item_code`-first matching + ambiguity flagging
- POS brand grouping by cleaned name; `menu:relinkItems` pour-source concept

### WHAT DOES NOT SUPPORT THIS
- No group entity; resolver absent; digit-suffix sub-brands split POS tiles
- One-menu-item→one-SKU is hardwired at click time; negative-only fallback, no failover
- `client-upgrade` lacks whole-unit (sealed) liquor consumption path

### P0 RISKS
- Snapshotting a group/virtual id instead of a real `inventory_items.id` → excise orphaning. Must not happen.
- Size-cross failover (180 SKU answering 750 sale) → 4× over-deduction. Match key must include `bottle_size_ml`.

### P1 RISKS
- Price divergence across sub-SKUs (menu price must govern; margins per SKU)
- Negative stock silently landing on the last source; operator never warned
- Chip collisions hiding a SKU's pegs (priced-source de-dup already does this)

### DATA-MODEL LIMITATIONS
- No group/priority columns; brand is name-derived, not an entity
- `current_stock` is derived display — authoritative availability is `counter_stock` for bar sales
- Stock-movement history can't express "which source SHOULD have served" (not needed, but notable)

### EXCISE / SCM TRACEABILITY RISKS
- Solely controlled by correct `inventory_item_id` on snapshot + movement — preserved if resolver runs pre-snapshot. SCM codes never merge; registers stay per-SKU by construction.

### BUSINESS DECISIONS REQUIRED
Allocation priority, negative-stock policy on last source, price/MRP governance, POS aggregate-stock display, consolidation scope (pegs vs sealed vs both).

### RECOMMENDED ARCHITECTURE
Parent display group (source_group + priority) over unchanged per-SKU inventory/menu rows; SKU resolved inside the billing transaction at consume time; snapshot/movement/excise unchanged; POS folds display only.

### RECOMMENDED IMPLEMENTATION ORDER
Schema → resolver → POS fold → Bar Stock group view + admin → sealed-consumption backport → backfill → test matrix.

### FILES LIKELY TO CHANGE
`database/db.js` (+migration), `database/schema.js`, `services/commercial/BillingTransactionService.js`, `services/commercial/StockConsumptionService.js`, `services/commercial/BillItemSnapshotService.js` (maybe), `electron/ipc/menu.js`, `electron/ipc/inventory.js`, `src/components/pos/posUtils.js`, `MenuBrowser.jsx`, `PosScreen.jsx`, `LiquorVariationModal.jsx`, `BarStock.jsx`, `MenuItems.jsx`, `preload.js`, tests.

### FILES THAT MUST NOT CHANGE
`ExciseReportService.js`, `stock_movements`/`bill_items`/`purchase_items` schemas, `StockService` movement writers, `ReversalService`, `tpPreview.js`/`tpCommit.js` matchers, all excise/print templates, historical data.

### NO-CODE AUDIT COMPLETE
