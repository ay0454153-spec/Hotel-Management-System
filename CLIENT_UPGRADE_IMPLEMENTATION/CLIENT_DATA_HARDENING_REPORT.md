# CLIENT DATA HARDENING REPORT

Date: 2026-09-17. Branch: `client-upgrade`. Scope: post-verification fixes only — no new features, no redesign, no production-data changes. Baseline maintained: **224 passed / 10 pre-existing failures** (210 + 14 new hardening tests, 0 regressions).

## 1. Recipe unit normalization — RESOLVED

**The 53 rows**: all `bottel`(52)/`bottal`(1) ingredient rows are **180ml liquor bottles** (whisky/vodka/rum/gin/brandy). Every affected raw-material record carries `purchase_unit=bottel`, `conversion_qty=180`, `consumption_unit=ML`, recipe qty=1. Evidence is conclusive — these are spelling variants of *bottle*.

**Decision**: normalize `bottel`/`bottal`/`bottle`/`btl` → canonical `BOTTLE` via `normalizeUnit()` in `RecipeService`. The original source unit is preserved in `recipe_ingredients.unit` for traceability.

**Conversion — data-driven, not invented**: `theoreticalConsumption` now bridges a purchase-unit recipe qty to the item's consumption unit via `conversion_qty` (1 bottel × 180 = 180 ML). It does **not** invent a bottle→ML conversion — when `conversion_qty` is absent it falls back to `convertUnit` and reports `unit_mismatch` rather than guessing. Verified: 1 bottel → 180 ML, `unit_mismatch=false`, 2 servings deduct 360 ML atomically.

## 2. TP duplicate import protection — RESOLVED

`commitTP` now checks for an existing matching purchase **before** creating a draft:
- **Primary fingerprint**: `supplier_id + tp_number + tp_date` (never TP number alone — avoids false collisions).
- **Fallback** (missing TP number): `supplier_id + tp_date + total_amount + notes LIKE 'TP import%'`.
- On match: skips the INSERT, records `{ auto_tp_no, tp_date, party_name, existing_purchase_id, existing_status }` in a `duplicates` array — **no duplicate draft created**, existing purchases untouched.
- **UX**: "Duplicate TP Detected" modal shows supplier, TP number, TP date, existing status + a **View Existing** button (opens the purchase). No silent re-import.
- No DB UNIQUE constraint added (collision semantics proven via tests first).

## 3. Menu pricing — RESOLVED (no invented prices)

- Imported menu items stay at **price 0** — never silently operational.
- New `menu:getUnpriced` IPC returns items with `price IS NULL OR price = 0`; `menu:setPrice` does a price-only update.
- **"Pricing Required"** button in MenuItems opens a bulk-pricing modal: search box, per-item price inputs, live `X need pricing · Y priced` count, Save Changes. Liquor prices and historical bill prices untouched.

## 4. Recipe consumption trigger — intentionally UNWIRED

`consumeForMenuItem` remains isolated — reachable only via `recipes:consume` IPC; **KOT and Bar do not call it**. Integration point documented: when the client chooses the firing event (bill generation / payment / manual), call `RecipeService.consumeForMenuItem(menuItemId, servings, { referenceType, referenceId })` per bill item — it validates all ingredient stock first and rolls back atomically on any shortfall.

## 5. Khata → customer — RESOLVED

- **Migration 24**: `bills.customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL` (+ schema.js parity).
- `createBill` populates `bills.customer_id` from `orders.customer_id` via a **guarded UPDATE** — no-ops on schemas lacking the column (keeps migration-only test DBs working).
- `completePayment` accepts `khataCustomerId` and stores it via a guarded UPDATE when a customer is picked.
- **UI**: the khata name field in the payment modal is now a customer picker — typing searches saved customers, selecting links `customer_id`; free-text still works (customer_id stays null).
- Historical khata records keep `khata_customer_name` free-text — **never rewritten**. Single customers model reused.

## 6. Test results

| Suite | Result |
|---|---|
| `npx vitest run` | **224 passed / 10 failed** |
| New `client-hardening.test.js` | **14/14 pass** |
| Baseline | 210/10 → 224/10 (0 regressions) |

Coverage: unit normalization (canonical map, bottel/bottal bridge, no-invented-conversion, atomic deduct), TP duplicate (same/different supplier/TP/date, missing-TP fingerprint), menu pricing (unpriced count, price-only update), Khata→customer (customer_id populated from order, null without customer).

## 7. Remaining genuine issues

- **Recipe consumption trigger** — still unwired by design; client must pick the firing event.
- **TP export** — not implemented (import-only).
- **Menu prices** — workflow provided; actual prices still need entry before go-live.
- **Pre-existing test failures** — 10 environment/prod-copy-dependent failures unchanged.

## Regression note

An earlier `createBill`/`completePayment` draft put `customer_id` directly in the INSERT/UPDATE column lists, which broke 66 tests on migration-only DBs lacking the column. Fixed by reverting to the original column lists and applying the customer link via **guarded UPDATEs** that no-op when the column is absent — restoring the 224/10 baseline.
