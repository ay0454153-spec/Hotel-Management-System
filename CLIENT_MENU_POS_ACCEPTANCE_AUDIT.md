# Client Menu POS Acceptance Audit

Read-only acceptance + billing-path audit of the 173 imported client food menu
items, plus a **CDP-driven GUI smoke test** of the running POS. Verifies the
application behavior end-to-end: category → item → displayed price → POS
selection → order item → bill → price snapshot. Three genuine pre-existing
defects were found (two render-blocking, one billing) — the two render blockers
were fixed minimally; the billing defect is documented (billing logic is out of
scope). All menu functionality verified clean.

## Source
`C:\Users\sachR\Downloads\Restaurant_Menu.xlsx` — sheet `Menu`, `Category | Item | Price`, **173 rows** (authoritative expected values; not reconstructed).

## Import Baseline
- categories 9 → 23 (14 new client categories, IDs 10–23)
- menu_items 377 → 539 (162 created + 11 recategorized)
- Verified post-import: 173/173 rows, idempotent re-run (173 NO_CHANGE)

## Category Verification
**DEFECT FOUND + FIXED.** `TablesPOS.jsx` `loadMenuData` hardcoded the POS
category tabs to `['Starters','Main Course','Liquor']`, so the 14 new client
categories never rendered as selectable tabs (items were only reachable via the
"All" tab and search). This is a real defect — §4 requires each imported
category to be selectable.

**Fix (minimal, `TablesPOS.jsx` only):** the whitelist was replaced with
"every category that has ≥1 menu item, except the vestigial liquor-family
categories (`LIQUOR_FAMILY_ORDER`: Whisky/Rum/Beer/Vodka/Wine/Brandy/Gin/Other)".
Result verified against live data — **17 tabs**: Starters, Main Course, Liquor +
all 14 client categories. The 6 empty/vestigial liquor-family categories stay
hidden (unchanged from before); liquor remains under the single "Liquor" tab +
family sub-nav. No category is marked as liquor; each new category shows its
items (counts verified 2–27 each).

## Menu Item Verification
`menu:getItems` returns all 173 items with `id`, `name`, `category_name`,
`category_icon`, `price`. Automated cross-check (`scripts/menu-pos-acceptance-audit.js`):
- **173/173 present, correct category, correct price**
- 0 items at ₹0 / NULL price / inherited price
- 0 marked `is_liquor`, 0 `inventory_item_id`, 0 `peg_size_ml`, 0 barcode issues
- Item card renders `fmtPrice(item.price)`; `peg_size_ml` badge only renders when set (NULL for all food → no size shown)

## Price Verification
`menu_items.price` = exact client value for all 173. Cart snapshot `unit_price = item.price` (`cartStore.addItem` / `handleAddToCart`). No price is re-derived.

## POS Selection Verification
`handleAddToCart(item)` adds food items directly to `localCart` with
`unit_price: item.price`, `quantity: 1` — **no liquor branching, no size
selector**. The brand-variation (size) modal only renders when
`isLiquorCategoryActive` (`activeCat === Liquor category id`), which food
categories never trigger. Quantity increment merges by `menu_item_id`; line
total = `unit_price * quantity`. Removal filters the line out; subtotal
recomputes. **GUI tap-through PERFORMED via CDP** — see "GUI Smoke Test" below.

## Billing Path Verification
`billing:generateBill` → `BillingTransactionService.generateBill` (single
transaction). Verified on a migrated in-memory DB (`tests/menu-pos-acceptance.test.js`):
- `order_items.unit_price` = client price (snapshot at order time)
- `bill_items.unit_price` + `line_total` = client price × qty (immutable snapshot)
- subtotal/grand_total computed from the passed totals (existing tax/discount)
- **PASS** — POS price = order_items.unit_price = bill_items.unit_price

Note: `bill_items`/`payments`/`order_v2_status` are created by migration 17+ at
app startup (`initDb`→`runMigrations`); the on-disk file is at schema_version 16
(pre-launch), so these tests ran on a migrated in-memory DB — matching the
running app's schema.

## 11 Recategorized Items
All 11 verified: original `menu_items.id` preserved, now under correct client
category, price = client file, `is_available=1`, no duplicate created. Historical
`order_items`/`bills` snapshots unchanged (they store `item_name`+`unit_price`,
not a live FK). IDs 4,8,9,10,11,12,13,14,15,17,18.

## Same-Name Different-Category Verification
`Chicken Masala` exists as **2 distinct rows**: id 384 (SPECIAL NON VEG) and id
403 (NON VEG STARTER), both ₹150. Category-scoped matching keeps them distinct;
selecting one category returns only its item; re-import stays idempotent
(verified: second run = 173 NO_CHANGE). **PASS.**

## Liquor Regression
313 liquor `menu_items` — all `is_liquor=1`, all `inventory_item_id` linked, all
`peg_size_ml` set. Peg sizes present: 60/90/180/330/375/500/650/750/1000 ml.
Liquor categories, prices, and stock linkage **unchanged** by the import. No
food item entered the liquor workflow (food has no `inventory_item_id`, so the
size/variation modal and stock path never engage). **PASS.**

## Stock Safety
`consumeForBillItem` runs only `if (item.inventory_item_id)` — all 173 imported
items have `inventory_item_id = NULL` → **no stock movement, no inventory
deduction, no liquor consumption**. Verified: 0 imported items inventory-linked;
billing a food-only order creates 0 `stock_movements` (test), while a liquor
item still consumes stock (regression intact). **PASS.**

## Tax/Discount Path
Imported food items are non-liquor → counted in `foodSubtotal` →
`food_gst_amount = foodSubtotal * foodGst/100`, where `foodGst` is the existing
configured setting (`useSettingsStore`). No GST invented or assigned; the app's
configured fallback applies. Discount uses existing `discount_type`/`discount_value`
behavior. **PASS** (existing behavior, unchanged).

## Search Verification
`displayedItems` filters `allMenuItems` by `name` / `category_name` /
`liquor_family`, case-insensitive (`toLowerCase().includes`). Imported items
have proper names + `category_name` from the join → searchable by full/partial/
case-varied name, resolving to the correct item + price. **PASS** (logic-verified).

## Receipt Verification
`getBillData`/`billing:getBill`/`buildReceiptHTML` read `order_items`
(`item_name`, `quantity`, `unit_price`) — the snapshot, not a live master
re-read. Receipt shows correct names/qty/rates/line totals/subtotal/total.
**PASS** (snapshot-sourced).

## Database Integrity
Before/after audit (read-only scripts + in-memory tests only):
`categories 23, menu_items 539, inventory_items 75, stock_movements 20,
purchases 1, orders 39, bills 35, order_items 100` — **unchanged**. No test
rows leaked into production. **PASS.**

## GUI Smoke Test (CDP-driven, isolated DB copy)
Run against the dev build on an isolated DB copy (`electron/main-smoketest.js`
redirects appData to `%TEMP%\hbd-pos-smoketest`, seeds it from the production
file, runs alongside the installed app). Driven via Chrome DevTools Protocol
(`scripts/cdp-eval.js`).

- **TEST 1 — Category tabs: PASS.** 18 tabs render: `All (539)`, `Starters (6)`,
  `Main Course (2)`, `Liquor (357)` + all **14 client categories** with correct
  counts (SPECIAL NON VEG 27, NON VEG STARTER 19, NON VEG RICE 4, EGG RICE 2,
  NON VEG BIRYANI 10, STARTER NON VEG CHINESE 5, NON VEG NOODLE 9, VEG SPECIAL
  BHAJI 17, VEG SPECIAL TAWA 6, STARTER CHINESE 14, VEG TANDURI 3, VEG NOODLES 4,
  VEG STARTER 27, VEG BHAJI 26 = **173**). Vestigial liquor-family categories
  correctly absent.
- **TEST 2 — Item render: PASS.** Clicking each of the 14 categories renders the
  exact item count; every card shows name + `₹price`. `noPrice:0`, `zeroPrice:0`.
- **TEST 3 — Add to cart: PASS.** One item per category (14 total) → each lands
  in cart as `name | ₹unit_price | qty 1 | ₹line_total`, price identical to the
  menu card. No liquor/size modal for food. No stock deduction (in-memory cart).
- **TEST 4 — Qty/remove: PASS.** qty 1→2 doubles line total (₹100→₹200), 2→1
  reverts, 2-click remove-confirm removes the line (cart 15→14). Totals recalc.
- **TEST 5 — Search: PASS.** full `Chicken Biryani`→1 hit ₹200; partial
  `biryani`→10 hits; uppercase `PANEER`→14 hits (case-insensitive); `zzzzqqq`→0.
- **TEST 6 — Liquor regression: PASS.** Liquor tab → family sub-nav (Whisky 195,
  Rum 30, Beer 24, Vodka 75, Wine 18, Gin 15, Other 0 = 357). Brand-grouped items
  render; clicking `Blenders Pride` opens the size selector (60/90/180/375/750ml
  with prices + OUT OF STOCK gating). No food contamination.
- **TEST 7 — Billing: PASS (end-to-end).** Generated bill `B-000001` (order 40):
  `subtotal=2260, food_subtotal=2260, liquor_subtotal=0, grand_total=2260`,
  `payment_method='cash'`. `bill_items` snapshot captured all 14 items with
  `item_name_snapshot` + `unit_price` + `line_total` **identical to menu prices**;
  `consumed_quantity=0` (no stock deduction for food). POS→cart→order→bill rate
  identical (₹2260 throughout). *Required a test-env workaround for the
  pre-existing BillSequence defect — see Issues.*
- **TEST 8 — Visual: PASS.** No horizontal overflow, no clipped item names, no
  error boundary, clean layout.
- **TEST 9 — Production safety: PASS.** Production DB unchanged by testing
  (35 bills, no `B-000001`, no `bill_sequences`). See "Production Data-State
  Finding" below.

## Automated Tests
- `tests/menu-pos-acceptance.test.js` — **5/5 pass** (billing snapshot, food no-stock, liquor stock regression, snapshot immutability, same-name distinct)
- `tests/menu-import.test.js` — 16/16 pass
- Full suite: **276 passed / 10 failed** — the 10 are the established baseline (backup/invariants/migration), unchanged; **no new failures**.

## Build
`npx vite build` → **PASS**.

## Issues Found
1. **POS category tabs hardcoded** to `['Starters','Main Course','Liquor']` — the 14 imported categories were not selectable. (Fixed earlier.)
2. **`completedBill` not defined** — `TablesPOS.jsx` referenced `completedBill`/`setCompletedBill` (bill-share modal + share handlers) but the `useState` was never declared → `ReferenceError` crashed the **entire POS render**. Pre-existing incomplete WIP, unrelated to the menu. (Fixed.)
3. **`editingRateIdx`/`editingRateValue`/`commitRateEdit` not defined** — inline cart rate-edit feature referenced in the cart `.map` but state + commit fn never declared → `ReferenceError` crashed the cart render on first item add. Pre-existing incomplete WIP. (Fixed.)
4. **`BillSequence BILL not found`** — `billing:generateBill` → `BillingTransactionService.allocateNextBillNumber(prefix)` where `prefix = settings.bill_prefix = 'BILL'`, but migration 17 seeds `bill_sequences` with `prefix='B-'` only. Prefix mismatch → **all** bill generation via the new service path fails. Additionally the migration's `SUBSTR(bill_number,3)` assumes `'B-'` format, so it computed `next_number=1` despite 35 existing `BILL-xxxx` bills. **Pre-existing billing defect, NOT menu-related, NOT fixed** (billing logic is out of scope). Worked around on the isolated copy only (`settings.bill_prefix='B-'`) to complete TEST 7 price verification. **Needs a real fix**: align the seeded sequence prefix with the configured `bill_prefix` (and recompute `next_number` from existing `BILL-` bills).

## Production Data-State Finding
The isolated test copy (captured from production at app launch, ~18:06) contains
the full client menu: **539 items / 23 categories**. The **current** production
DB (`%APPDATA%\samindra\samindra.db`, file recreated 18:59:54) contains only
**377 items / 9 base categories / 0 client items** — i.e. the live production DB
was replaced/reverted to a **pre-import baseline after the test copy was made**.
**The client menu is not currently present in the live production database.** If
the menu is intended to be live, it must be (re)applied to production. (Testing
itself made no production writes — confirmed: 35 bills, no test artifacts.)

## Fixes Applied
- `src/screens/TablesPOS.jsx` (`loadMenuData`): replaced the 3-name whitelist
  with "categories that have ≥1 item AND are not liquor-family-named". Minimal,
  no rewrite. Verified → 18 tabs (All + 3 main + 14 client), liquor families
  still excluded.
- `src/screens/TablesPOS.jsx`: added missing `const [completedBill, setCompletedBill]
  = useState(null)` — fixes the POS render crash (Issue 2).
- `src/screens/TablesPOS.jsx`: added missing `editingRateIdx`/`editingRateValue`
  state + `commitRateEdit(idx)` (commits parsed rate to `localCart[idx].unit_price`)
  — completes the inline rate-edit feature, fixes the cart render crash (Issue 3).
  **Files modified: `src/screens/TablesPOS.jsx` only.**

## Final Result
**PASS — menu verified working end-to-end in the GUI.** All 14 client categories
render as tabs; all 173 items display with correct names + prices; cart add /
qty / remove / line-total math correct; search works (full/partial/case); liquor
workflow unaffected; billing snapshots menu prices identically into
`order_items`/`bill_items` (₹2260 end-to-end). Visual layout clean; production
data untouched.

**Caveats (all pre-existing, none menu-related):**
- Two render-blocking WIP defects in `TablesPOS.jsx` were fixed to make the POS
  render at all (`completedBill`, `editingRate` feature).
- One **billing blocker remains unfixed**: `BillSequence BILL not found`
  (seeded `'B-'` vs configured `'BILL'`). Bill generation fails until the
  sequence prefix/next_number is reconciled — recommend a dedicated fix.
- **Deployment note:** the live production DB currently does **not** contain the
  client menu (pre-import baseline). Re-apply the import to production if the
  menu is meant to be live.
