# Sarovar — EOD Counter Closing-Stock Audit (pre-implementation)

**Client**: Sarovar Bar And Restaurant, Chandrapur — branch `sarovar`, DB `clients\sarovar\samindra.db` (schema v65).
**Source file reviewed**: `counter Stock October 2026.xlsx` (their manual daily closing register).
**Status**: audit/design only — no code written.

---

## 1. What their Excel actually does

### `ClosingStock` sheet — A1:RE337 (336 item-rows × ~420 cols)

Wide ledger: **one repeating ~16-column block per day of October**. Each day's block:

| Field | Meaning |
|---|---|
| Opening / Opening SBR | sealed-bottle count at day start (+ SBR sub-register count) |
| Receiving / Receiving SBR | bottles received onto the counter that day |
| Closing / Closing SBR | sealed-bottle count at day end |
| Sales / Sales SBR / Total Sale | billed + register sale counts |
| **Loose Opening (g)** | weight of the open/partial bottle at day start |
| **Loose Receiving (g)** | weight added when a fresh bottle is opened |
| **Loose Weight (g)** | observed open-bottle weight at EOD |
| **Loose Closing (g)** | recorded closing weight |
| **Loose Sale (ml)** | `(opening + receiving − closing) ÷ g-per-ml` → liquor actually poured |
| fixed qty required | restock par for tomorrow |

Worked example (RS 2L, Oct day 1): loose open 1839.66g − loose close 1634.42g = 205.24g ÷ 1.069 g/ml ≈ **192 ml poured** — reconciled against billed peg sales to catch pilferage/freebies.

### `Sheet1` — A1:I30 — bottle tare-weight table

`brand + size → empty-bottle grams` (mm green apple 750 = 330g, bacardi limon 750 = 585–690g, ballantine 750 = 180g...). Columns also carried: full weight, empty weight, liquor weight, **per-ml weight** (≈1.07 g/ml), actual weight, liquor weight. This is how a phone scale reading becomes "X ml remaining in the open bottle."

**The workflow**: EOD → weigh every open counter bottle → loose-ml poured reconciled with billed sales → variance = shrinkage. Sealed counter bottles counted manually.

---

## 2. What the app already has (reuse — do NOT rebuild)

| Need | Exists today |
|---|---|
| Counter pool | `inventory_items.counter_stock` (store/counter/current split, `current = store + counter`) |
| Counter loading | `stock_movements` types `issue_to_counter` / `return_to_store`; `inventory:adjust` splits pools correctly |
| Fractional bottle entry | `BottleStockInput` + `splitBottleStock`/`joinBottleStock` (bottles + decimal) |
| Per-brand pour structure | `is_parent_brand`/`parent_item_id`/`pour_priority` ladder; `peg_size_ml` on menu items |
| Counter par / auto flags | `counter_par`, `counter_auto` columns already on `inventory_items` |
| Consumption ledger | `consumption_movements` + `pourConsume.js` — every billed pour is already recorded in ml |
| Bar Stock UI | `BarStock.jsx` (2705 lines) — stock grid, health badges, `StockCellEdit`, `OpeningStockImport` |

## 3. Gaps — what the Excel does that the app can't yet

1. **No loose-bottle state.** Nothing stores "open bottle, X grams / X ml remaining" per inventory item. `counter_stock` is a single number — a 2L bottle at 60% shows as 0.6 bottles, but there is no *weighed* truth to reconcile against.
2. **No tare-weight reference.** Need a `bottle_tare` table: `inventory_item_id (or brand+size) → empty_bottle_g, g_per_ml, measured_full_g`. Seedable from their `Sheet1` (29 rows).
3. **No EOD closing snapshot.** No daily `counter_closing` record: date, item, sealed_count, loose_g, loose_ml, computed loose sale, billed pour sale, variance.
4. **No variance reconciliation view.** App knows billed pours (ml) per day per brand; Excel's whole point is *weighed* vs *billed*. The report must join `consumption_movements` to the day's weighed delta.
5. **No "load counter" quick action on Bar Stock.** Client wants a button per brand row: "Load counter" → `issue_to_counter` movement (store→counter), default `counter_par` or prompted qty — marked/yellow-highlighted so they see which brands still need loading (the "yellow line" they describe = pending/reorder rows).

## 4. Proposed design (to confirm before build)

**New tables** (one migration):
- `bottle_tare(item_id PK, size_ml, empty_g, g_per_ml, full_g)` — seeded from `Sheet1`, editable in Bar Stock item editor.
- `counter_close(id, date, item_id, sealed_count, loose_g, loose_ml, open_loose_ml, poured_ml_calc, billed_ml, variance_ml, closed_by, created_at)` — one row per item per day, UNIQUE(date, item_id).

**Flows**:
- **EOD Closing panel** in `BarStock.jsx` (or tab): per liquor brand row → enter grams on scale → app computes `loose_ml = (g − tare_g) / g_per_ml` → row shows billed-pour ml vs weighed ml → **variance row highlighted amber/yellow** (the client's "yellow line") when |variance| > tolerance (suggest 1 peg = 60 ml).
- **Load counter button** per row: `issue_to_counter` movement of `counter_par` (or prompted) bottles; row's "needs load" state cleared; movement lands in the existing ledger so excise replay + current_stock stay consistent.
- **Closing report**: daily grid = their Excel block (Opening, Received, Closing sealed, Loose open/close ml, Weighed sale, Billed sale, Variance), exportable via existing `reportDoc`/ExportMenu (xlsx/print) — day-column layout if they want the month view, or per-day sheet for print.

**Reuse notes**: all writes go through `stock_movements` (issue_to_counter) — never raw column updates — so `_syncCurrentStock`, excise replay, and audit trails stay intact. Sealed count = `counter_stock` whole bottles; loose tracked separately in `counter_close`.

## 5. Item classification re-audit — CORRECTED (2026-10-26)

Earlier flag ("all is_liquor=0") checked **`menu_items`**. The flag that actually
drives stock routing is **`inventory_items.is_liquor`** — `StockConsumptionService`
joins `bill_items → inventory_items` and routes `liquor→counter`, `non-liquor→store`.

### `inventory_items` — already correctly classified (334 items)

| Category | Items | is_liquor | Screen |
|---|---|---|---|
| Whisky | 217 | 217 ✓ | Bar Stock |
| Rum | 34 | 34 ✓ | Bar Stock |
| Beer | 26 | 26 ✓ | Bar Stock |
| Vodka | 20 | 20 ✓ | Bar Stock |
| B**Openeng counter-etock e ad**|— l8st day-blo ✓aClrsi gS+ Loose Weight → `countec_stkck`  i| `inventoy:adjust``adjustment` mvements o theldg shows e open position; ~3 entity-normalized name fixes first
| Wine | 7 | 7 ✓ | Bar Stock |
| Liqueur | 3 | 3 ✓ | Bar Stock |
| Gin | 2 | 2 ✓ | Bar Stock |
| Brandy | 2 | 2 ✓ | Bar Stock |
| Beverages | 7 | 0 ✓ | Kitchen Stock |
| General | 4 | 0 ✓ | Kitchen Stock |
| Cigarettes | 4 | 0 ✓ | Kitchen Stock |

**Bar/kitchen separation is `is_liquor`** in this app: `inventory:getAll` filter
`liquor` = `is_liquor=1` (BarStock.jsx), `kitchen` = `is_liquor=0` (KitchenStock.jsx).
Non-liquor bar-sold goods (sodas, water, cigarettes, disposables) correctly sit in
Kitchen Stock — they are NOT liquor and must stay `is_liquor=0`. No backfill needed.
`menu_items.is_liquor` is unused on the billing path (all-0 is cosmetic).

### Stock pools — ALL ZERO (334 items: 0 counter, 0 store)

The DB was never stock-loaded. **The xlsx's last populated day-block (index 22 ≈
Oct 22–23) IS the opening counter stock to import**: per item, `Closing` sealed
bottles + `Loose Weight` grams → ml via per-item g/ml (col C) → `counter_stock`
(decimal bottles via `splitBottleStock`). Store stock stays 0 until purchase
entries begin.

### menu→inventory linkage — 933/1150 linked

The 217 unlinked items are exactly the Food category — correct: food consumes via
`recipes`/`recipe_ingredients` into kitchen store stock, not direct bottle draws.

### ClosingStock → inventory name match — 321/335 hit (~96%)

Misses are parse artifacts, not missing data: `J&amp;b 750`, `Black &amp; White
750/180` (HTML `&amp;` entity — decode on match), plus ~10 junk `"0"` footer rows.
Real unmatched items ≈ 3, fixable with a normalized-name pass.

### categories table — `item_type` = bar/kitchen station

`categories.item_type` marks each menu category `bar` vs `kitchen` (Food = kitchen,
rest = bar). It drives menu/print routing — distinct from inventory `is_liquor`.

## 7. Open questions for client

1. **"Yellow line"** — confirm it means the variance/needs-loading highlight row (my reading), not something else.
2. **SBR columns** — is SBR a second register (bottles + pegs?) or excise sub-register? Affects whether closing needs 2 counters per day.
3. **Tare weights** — `Sheet1` has 29 rows; missing brands need weighing once (one-time setup task for staff).
4. **Month-wide view vs per-day sheet** — their Excel is month-wide; a touchscreen POS works better per-day with month export.
5. ~~**Who closes**~~ — **ANSWERED: owner only.**

## 8. Suggested build order (when approved)

1. **Opening counter-stock load** — last day-block Closing + Loose Weight → `counter_stock` via `inventory:adjust` (`adjustment` movements so the ledger shows the opening position); ~3 entity-normalized name fixes first.
2. Migration: `bottle_tare` + `counter_close` tables + IPC (`stock:eodSnapshot`, `stock:closeDay`, `inventory:loadCounter`).
3. `bottle_tare` seed from Sheet1 → Sarovar DB.
4. Bar Stock: Load-counter button + EOD panel + amber variance rows.
5. Closing-stock report + export; then the per-day loop for the client to run live.

---

## 9. End-to-end verification pass (2026-10-26, audit only — no code)

Chain: source files → DB → POS/billing → stock consumption → counter → EOD close.

| Link | Result |
|---|---|
| CSV → `menu_items` | **1150/1150 present**, 0 price mismatches; names normalized `((750ML))` → ` 750ml` |
| `menu_items` → `inventory_items` | **933/1150 linked**; all 217 unlinked = Food (recipe-driven, correct); **0 dead refs**; **596/596 peg items** linked to parent bottle SKU |
| Prices | `menu_items.price` == `restaurant` tier for all (0 diffs); 5 tiers populated (ac/counter/hut/parcel ≈1148 each) — **but no billing path reads them**: POS prices off `menu_items.price` (restaurant tier); the other 4 are dormant data until an area-pricing feature exists; 2 items lack a `restaurant` tier |
| Recipes | 16 recipes × 1 ingredient — they are the item→SKU map for **non-liquor** sells (sodas, water, cigarettes, glass, snack); all 16 `recipe_ingredients` resolve to valid inventory items |
| Inventory integrity | 334 flat items (no parent shells); `excise_class` set (spirits 286, fermented 21, wine 7, mild 5, null 15); `bottle_size_ml` on all 319 liquor; **`scm_item_code` NULL on all 334** (excise register will lack SCM codes); **`counter_par` NULL on all** (par-driven load/auto-replenish can't fire until pars are set) |
| Stock pools | **all zero** — xlsx last day-block (idx 22) is the opening counter load; 321/335 name hits, ~3 real fixes (`&amp;` decode) + junk `"0"` rows |
| Bar/Kitchen split | `is_liquor` on `inventory_items` drives both `inventory:getAll` filters (BarStock vs KitchenStock screens) — already correct, verified per-category |
| Consumption routing | liquor→`counter_stock`, non-liquor→`store_stock` (inv.is_liquor via bill_items join); with all stocks at 0, every sale underflows negative until the opening load lands — **import must precede first live bill** |
| App state | `restaurant_name`/`address`/`excise_district=Chandrapur`, `FL-III`, GST 5/28, `closing_time` 23:00, 1 floor × 10 tables, owner user `Admin` (password set, **no PIN**), `setup_complete` |
| **Activation** | **`activation_key` is EMPTY in this DB** — registry holds `C3091B5E…`; the known reg.exe-fallback race can show a false Activation screen on launch. Fix = write the key into `settings.activation_key` (or let `license:getStatus` auto-write when it runs clean) |

### Verdict

Data chain is coherent end-to-end. Three pre-live items: **(a) opening counter-stock import** (xlsx day-block 22), **(b) activation_key** (client activates on their machine via setup wizard — on this dev box the registry key covers it), **(c) `counter_par` population** — free during import, see §10.

---

## 10. Production load plan — dry run executed (read-only, nothing written)

**Script**: `_dryrun_opening_stock.js` → preview CSV written to
`clients\sarovar\imports\opening_counter_stock_preview.csv`.

Day-block 22 columns verified live (Opening/Receiving/Closing/Sales/Loose* all
resolve). Result:

- **324 items matched, 0 unmatched** — `&amp;` entity decode + junk-row filter
  resolved every earlier miss.
- **38 sealed bottles + ≈23.7 L loose** on the counter; **59 items carry stock**.
- Loose grams→ml via per-item tare (Sheet1) where known, else per-item g-per-ml
  (col C). Sanity: RC 2L = 1794 ml of 2000 ml open bottle; RS 2L = 368 ml.
- **`counter_par` comes free** — xlsx `Fixed Qty`/`fixed qty required` columns
  map 1:1 onto `inventory_items.counter_par` during the same import.
- `inventory:adjust` writes `adjustment` movements so opening stock lands in the
  audit ledger — no raw column writes.

### Handover split

| We deliver loaded | Client does in setup wizard |
|---|---|
| Menu (1150) + 5-tier prices | Activation key (their machine) |
| Inventory (334, classified) | Excise licence no., GSTIN, address |
| **Opening counter stock** (this import) | UPI id(s), printer names |
| Tare table (bottle_tare, 29 seeds) | Staff users + PINs |
| `counter_par` from xlsx | Table/floor naming if different |

### Still pending client answers

Yellow-line semantics, SBR column meaning, month-view vs per-day print.

---

## 11. Kitchen Stock complaint — root cause (2026-10-26, audit only)

Screen shows 15 rows, all `Out of Stock`, `—` under COST PER UNIT. Verified
against `Item_AreawisePrice_99722.csv` + `item_recipee_converted-1.xlsx`:

### Finding 1 — the row set is complete (by design)

The 15 rows = **exactly** the client's sellable non-liquor items from the CSV's
`Beverages Menu` section (4 cigarettes, 4 sodas, 4 waters, 2 sprites, glass,
disposable glass, chair breakage, snack 10 + miscategorized Tuborg). The 217
`Snacks`/`Food` menu items have **no stock SKUs** — recipe-driven model, they
were never meant to appear in Kitchen Stock. Nothing is missing row-wise.

### Finding 2 — "prices missing" = no purchase costs in source data

`cost_per_unit = 0` and `mrp = NULL` on all 15 (and on all 334 items). The CSV
is a *sale-price* list — it carries no buy prices. Costs populate via
Purchases entries later, or a cost sheet if the client supplies one.

### Finding 3 — Tuborg Classic 650 is miscategorized (the real bug)

`inventory_items.id=247`: `category='Cigarettes'`, `is_liquor=0`,
`excise_class=NULL`. Every other Tuborg (ids 63,64,118,129,244,248) is
`Beer`/`is_liquor=1`/`fermented`. The counter workbook lists it at row 299 as a
counter beer (today's import already wrote `counter_par=24` to it).

Impact if unfixed: appears in Kitchen Stock not Bar Stock; a sale of menu 234
consumes `store_stock` via the recipe path instead of `counter_stock`; absent
from the excise register.

**Fix (one row)**: `category='Beer'`, `is_liquor=1`,
`excise_class='fermented'`, `unit='bottle'` — then it behaves identically to
Tuborg Strong 650 (id 248). Dead recipe row (recipe 1, menu 234→inv 247) is
then bypassed by the liquor path and can be deleted.

### Finding 4 — duplicate menu rows share one SKU (client decision)

`Mw Water. 1l`/`Mw Water. 500` are **Aquafina** rows (barcode 8902080…) and
`Cd Soda. 250` a second soda — all three link to the Kinley/Campa inventory
rows. Either stock both brands (split into separate inventory items) or
leave as one pooled SKU. Works as-is; question is reporting granularity.

### Finding 5 — food items can't appear in Kitchen Stock: the client's own data has no food ingredients

`item_recipee_converted-1.xlsx` ("Recipe Report", 934 items) maps every stockable
item to its raw material — peg variants → bottle SKU (Glenwalk 1l ((30ML)) →
Glenwalk 1l, 30 ML), sellables → themselves (Snack 10 → Snack 10, 1 Piece).
Coverage confirmed by name-match: **930 of 1150 menu items are in the file;
all 217 Food/Snacks items are absent — zero rows**. DB side matches:
0 of 217 food items have a recipe, 0 have an `inventory_item_id` link.
Zero cooking ingredients exist anywhere in their source system. Only 3
"missing" raw materials = `&amp;`-encoded names (J&B, Black & White — exist).

So: food items not showing in Kitchen Stock is **not an import bug** — there is
literally no kitchen raw-material data for them in any of the three files.
Their old POS treated food as made-to-order, unstocked.

**To make food items appear in Kitchen Stock (data fix, no code):**
- **Option A — countable dishes**: create one `inventory_items` row per food
  item (`is_liquor=0`, category `Food`, unit `pieces`) + set
  `menu_items.inventory_item_id` + self-recipe (dish → itself, 1 Piece) —
  exactly the "Snack 10" pattern from their own file. 217 inserts, fully
  derivable from existing data. Downside: kitchen must "stock" dishes to sell
  them — turn store-par to 0 / allow negatives, or keep stock at 0 and let
  counts just go negative.
- **Option B — real ingredient deduction**: client supplies an ingredients
  list (chicken kg, oil L, paneer…); we create those SKUs + per-dish recipes.
  Not derivable from current files — needs client input.

Recommend **A now** (visibility + optional counts) and **B later** only if they
actually want ingredient-level deduction.

### Kitchen-stock sync plan (when approved)

1. One-row fix on inv 247 (Finding 3).
2. Opening counts for the 15 items if the client holds them physically —
   via Kitchen Stock adjust or the same import style.
3. `cost_per_unit`/`mrp` fill from the client's purchase/wholesaler list.
4. Brand-split decision on Aquafina/second-soda (Finding 4).
