# LIQUOR SUB-BRAND CONSOLIDATION — UI/UX + BACKEND DESIGN (NO CODE)

Companion to `LIQUOR_SUBBRAND_STOCK_ALLOCATION_MASTER_AUDIT.md`. This is the "how we'd do it" plan — design only, nothing implemented.

**Owner decisions locked (2026-10-06):** chips show **group-total** stock · **no split-line** (one sale line consumes one SKU) · **NEVER negative** — failover only: if no sub-brand can cover the sale, nothing is consumed (logged; bill still completes — same as an unlinked item today) · failover **silent at POS** — the sub-brand is never shown to the cashier; it surfaces only in Bar Stock / history / excise · **no wholesale/MRP concern** — this client doesn't use it (that was the Prince Bar build); consolidated menu rows price exactly like today's rows · **sub-brand creation reuses the existing Add/Edit liquor popup as-is** — same form, same fields · **scope = PEGS ONLY** (30/60/90ml pours off the bottle) — sealed bottles, pet bottles, and any other sale type are NOT consolidated: those menu rows keep linking 1:1 to a real sub-brand SKU and consume it directly, exactly as today · **residue sits** — a fractional open bottle below one peg is never auto-drained; it stays on that sub-brand's counter until the operator clears it (no new action needed).

**Owner's chosen UX model — PARENT BRAND = DISPLAY SHELL ONLY:** the parent "brand" is NOT a real SKU. It never has an `scm_item_code`, never holds or consumes stock, is never purchased — it exists only as the POS display face whose stock = collective stock of its sub-brands. Sub-brands are completely normal inventory items — they are the *main* brands for every internal surface: own SCM code, own excise class, own store/counter/NTP pools, own TP matching, normal Bar Stock rows with the same layout and same stock columns. The RS1/RS2 distinction exists ONLY internally — for the counter, bills, and daily operation it is just "RS" showing the combined total. Creation order: add the brand (display item) first → create sub-brands *out of it* via right-click "Add sub-brand" (same Add/Edit form) — repeat for as many as needed; the shell auto-aggregates their stock. The parent's `display_name` is the tile caption on top; each sub-brand's name + `scm_item_code` is what excise/SCM sees.

---

## A. THE ONE-SENTENCE DESIGN

**Inventory stays per-SKU; menu rows hang off a display-only parent shell; the billing transaction picks the actual sub-brand SKU at consume time.**

Customer sees one "Royal Stag" tile with one 60ml chip. At bill commit the system resolves the parent → its sub-brand SKUs → first available by priority → snapshots *that sub-brand's* `inventory_item_id` into `bill_items`. Excise, SCM, purchases, reversals, and reports only ever see the real sub-brand SKU — the parent shell is invisible to all of them.

---

## B. SCHEMA (one migration, additive) — VIRTUAL PARENT MODEL

```
inventory_items.is_parent_brand  INTEGER NOT NULL DEFAULT 0  -- 1 = display shell, not a SKU
inventory_items.parent_item_id   INTEGER NULL → inventory_items.id   -- set on SUB-BRAND rows
inventory_items.pour_priority    INTEGER NULL                -- sell order within siblings
```

- **Parent row** = an `inventory_items` row with `is_parent_brand=1`: carries `name`/`display_name`, `category`, `bottle_size_ml`, `excise_class`/`origin` (metadata only). `scm_item_code` always NULL, `store_stock`/`counter_stock`/`current_stock` always 0, `cost_per_unit`/`mrp` unused.
- **Hard rule:** the shell id NEVER appears in `stock_movements`, `purchase_items`, or `bill_items.inventory_item_id` — those always carry the sub-brand's real id. Excise registers therefore print the SUB-BRAND name + SCM code exactly as today; the shell is invisible to excise.
- **Parent is per brand+size** ("Royal Stag 750" shell groups only 750ml sub-brands; a "Royal Stag 180" shell groups the 180 set). Enforced: a child's `bottle_size_ml` must equal its parent's. One brand spanning multiple sizes simply has multiple shells — POS folds them into ONE tile by cleaned name anyway.
- **Sub-brand rows** = normal items with `parent_item_id` → parent id. They keep own SCM, stock, excise — untouched.
- **Menu rows** (sealed + pegs) link `inventory_item_id` → the PARENT shell. `menu:getItems` then returns the shell's `bottle_size_ml`/`display_name` naturally; `counter_stock` on parent rows is computed as **Σ children's counter_stock** so chips show group total with no frontend change.
- **Sub-brands never get menu rows** — they are stock-only SKUs. That alone eliminates duplicate tiles and colliding chips: the POS only ever sees parent-driven rows.
- Nothing else changes — `bill_items`, `stock_movements`, `purchases`, excise untouched.

---

## C. BACKEND FLOW — WHERE THE FORK GOES

Current consume choke point (`BillingTransactionService.generateBill` per-item loop):

```
item {menu_item_id, inventory_item_id, peg_size_ml}      ← cart line
        │
        │  NEW STEP: resolveSource(item)
        │    1. item's inventory_item_id → is_parent_brand=1?
        │       no → today's path (normal SKU or ungrouped item)
        │    2. children = items WHERE parent_item_id = shell id
        │       (bottle_size_ml matches by construction — enforced)
        │       ORDER BY pour_priority, id
        │    3. pick first with counter_stock >= needed
        │       → none can cover → consume NOTHING — bill completes,
        │       logged as "all sub-brands out of stock". NEVER
        │       negative on any sub-brand — failover exists precisely
        │       so negative never happens
        │    4. NO children at all → consume NOTHING (same path)
        │       — the shell is NEVER a stock carrier
        │    5. NEVER split — one bill line consumes exactly one SKU
        │
        ▼
BillItemSnapshotService.createSnapshot({inventoryItemId: resolvedSku, ...})
StockConsumptionService.consumeForBillItem(billItemId)   ← unchanged
```

Everything below the snapshot line is untouched. Reversal automatically returns stock to the SKU that actually poured. Cancellation, excise replay, SCM file — zero changes.

Also needed:
- `createBillFromOrder` gets the same resolver call (mirror loop).
- `_enrichBillItems` already joins inventory for `is_liquor` — resolver reuses that lookup, no extra query beyond one group read per item.
- Sealed-bottle consumption path must be ported back to `client-upgrade` (`invalidPeg` gap flagged in the audit) before sealed sales can flow through the resolver.
- `menu:calculatePrice` unchanged — price is a menu-row property, not a SKU property.

---

## D. POS UX — WHAT THE COUNTER SEES

- **One tile per brand.** Sub-brands have no menu rows, so they never render tiles — the only rows on screen come from the shell. "Royal Stag 1"/"Royal Stag 2" as stock SKUs produce zero POS surface; the "Royal Stag" tile is driven entirely by the shell's `display_name`. Multiple shells (750/180) fold into the same tile by the existing `cleanName`/`brandKey` grouping — no extra work.
- **One chip per size.** A 60ml chip exists once per (shell × pour size). Which sub-brand actually serves is invisible — that is the point.
- **Stock display — LOCKED:** chip shows `Σ counter_stock` of the sub-brands (group total). Sourced from `menu:getItems` returning the shell's `counter_stock` as the children sum — POS code unchanged.
- **Right-click menu**: "Edit sizes & pegs" opens `LiquorVariationModal` scoped to the shell (one bottle-section per shell; each section can show a subtle "N sources" hint in edit mode). Add-peg flow unchanged: it targets the shell's `inventory_item_id`.
- **No operator picker at the counter — LOCKED.** Failover is silent; the tile never names the sub-brand. The audit trail (bill_items → inventory_item_id) records the SKU for anyone who needs it later.
- **Create-from-POS affordance:** brand tile right-click menu (existing `onBrandRightClick` context menu — already has Price/Add-peg/Edit) gains an owner/manager entry "➕ Add sub-brand" → opens the same liquor Add/Edit form with the shell pre-linked. Cashiers don't see it (role-gated like the other edit entries).

## E. BAR STOCK UX — WHAT THE OWNER SEES

- **Default view stays per-SKU** — Bar Stock is the excise-facing surface; RS1 and RS2 remain fully normal rows: own stock cells, issue/adjust/history/pool/TP-NTP actions, exactly "as it is".
- **Shell row** renders as an aggregate row: name + "brand" badge, stock columns = Σ children, actions limited to Edit (name/display_name/priority) + "Add sub-brand" + expandable children list. Stock mutations disabled — the shell physically cannot hold stock.
- **Row badge**: sub-brand rows get a small link icon + shell name ("sub-brand of Royal Stag").
- **Sub-brand creation here too:** shell row action or Edit-modal button "Add sub-brand" → same Add/Edit liquor form, `parent_item_id` pre-set. Repeatable — add as many as needed.
- **History modal unchanged** — movements are per-SKU; the shell has none.

## F. ADMIN / SETUP UX — BRAND SHELL + SUB-BRAND MANAGEMENT (owner's model)

- **Creation order (owner-specified):** brand first, then sub-brands *out of it*.
- **Create a brand:** the existing Add Item form gets one toggle — "This is a brand (sub-brands feed its stock)". Brand mode hides SCM/stock/cost/MRP fields (display-only); stores `is_parent_brand=1`, name, display_name, category, bottle_size_ml, excise metadata. Menu rows are then created/relinked onto it so the tile exists immediately (stock shows 0 until sub-brands arrive).
- **Create sub-brands:** right-click the brand tile (POS) or shell row (Bar Stock) → "Add sub-brand" → the **existing Add Item popup reused as-is** — same form, same fields, nothing new to learn; opened *from* the shell with `parent_item_id` pre-set and category/excise/bottle_size pre-filled; own name (`Royal Stag 1`), `scm_item_code`, stock, cost entered normally. "Add another" loops back — N sub-brands in one session. The shell's displayed stock recalculates as the children sum automatically.
- **Edit:** sub-brand rows edit like any item; the form shows a read-only "Sub-brand of: Royal Stag" line + an Unlink button (clears `parent_item_id` — instantly a standalone SKU, zero data loss). Shell edit exposes only name/display_name/bottle_size/excise metadata.
- **Pour priority:** simple number field on the sub-brand ("sell order"); unset → id order ≈ FIFO by creation. Drag ordering possible later — number field first.
- **Menu rows:** peg/sealed rows point at the SHELL's `inventory_item_id`. Onboarding a consolidated brand = create shell → create sub-brands → `menu:relinkItems` (already exists) repoints the brand's menu rows to the shell. No new menu schema.
- **Guards:** a sub-brand cannot itself have children (one level only); menu rows cannot link to a sub-brand row (blocked with "link to the brand"); a shell cannot be purchased/TP-matched/adjusted; deleting a shell is blocked while children exist (unlink first).

## G. EDGE CASES — BEHAVIOR CONTRACT

| Case | Behavior |
|---|---|
| Shell has one sub-brand | Resolver picks it — degenerates to today's path |
| Shell has NO sub-brands yet | Sale consumes NOTHING (same as an unlinked menu item today) — bill completes, logged; the shell is never a stock carrier |
| Sub-brand has no counter stock but open bottle exists (fractional) | `counter_stock ≥ needed` still prefers it; fractional values are REAL quantities |
| Sealed bottle / pet bottle / other sale type on the same brand | **LOCKED: not consolidated** — its menu row links 1:1 to a real sub-brand SKU (operator picks which); consumes that SKU directly as today |
| Fractional residue below one peg | **LOCKED: let it sit** — stays on the sub-brand's counter until operator adjusts/reissues it; no automatic drain |
| No sub-brand can fully cover (all < needed, incl. all ≤ 0) | **LOCKED: consume NOTHING** — bill completes, logged as "all sub-brands out of stock". Never negative anywhere. Note: a fractional open bottle below one peg is never auto-drained — it stays as residue until adjusted/reissued |
| Sale qty > any single sub-brand, but group total covers it | **LOCKED: no split** — since no single sub-brand covers, consume nothing (logged) — the owner's rule, applied literally |
| Bill cancelled | Reversal restores whichever sub-brand was snapshotted — correct by construction |
| TP receipt for RS2 | Unaffected — TP SCM-matches the sub-brand directly; shell excluded from name-match candidates |
| Same brand, different bottle sizes | Separate shells per size (child size must equal shell size); both fold into one POS tile by name |
| Barcode/short-code | Resolves a menu row → shell → sub-brand at bill time as normal |
| Manual order item (custom name, no menu link) | `inventory_item_id` NULL → no consumption, as today |
| Alt-ledger tables | Exempt-pool logic sits inside movements/`annotateMovements` — shell resolution upstream doesn't affect it |
| Shell accidentally targeted by stock op | Guarded — stock mutations (adjust/issue/set/purchase receipt) reject `is_parent_brand` rows |
| Excise sees the shell? | `is_liquor=1` enters the dataset scan but has zero stock + zero movements → `hasActivity` filters it out. Registers print the SUB-BRAND's name + SCM — the shell never appears in any register |

## H. ROLLOUT / MIGRATION

1. Migration adds the three columns — dormant, no behavior change.
2. Guards first: stock ops reject `is_parent_brand`; TP name-match skips shells; `menu:addItem` blocks linking to sub-brand rows.
3. Resolver wired in `generateBill`/`createBillFromOrder` — non-shell items pass through untouched.
4. Admin affordances ship: Add-Item "brand" toggle, "Add sub-brand" (POS right-click + Bar Stock), shell aggregate row, unlink.
5. POS fold — menu rows relinked to shells; sub-brands carry no menu rows so no duplicate tiles ever render. `menu:getItems` returns shell `counter_stock` as Σ children.
6. Backfill: existing same-brand/same-size live pairs (Blenders Pride 315/525 etc.) → create shell, link children, relink menu rows — **operator confirms each**, never auto-merged.
7. Regression: excise replay + billing/cancellation/TP suites identical for ungrouped items; new suite covers the §27 matrix from the audit.

## I. DECISIONS — LOCKED / REMAINING

**Locked by owner (2026-10-06):**
1. Chip stock = **group total**.
2. **No split-line** — one bill line consumes one SKU. **Never negative**: if no sub-brand can cover, nothing is consumed (logged; bill still completes).
3. POS stays **silent** on which sub-brand poured — visible only in Bar Stock/history/excise.

**Resolved since:** wholesale/MRP is NOT used by this client — no tier question · never-negative confirmed — no sub-brand ever goes below zero · scope is **pegs only** — sealed/pet/other bottle types stay 1:1 unconsolidated · residue **sits** until the operator clears it.

**Remaining open (non-blocking):**
4. Pour-priority input style — simple number field (recommended) or drag order.

## J. WHAT DOESN'T CHANGE — LOCKED

- `ExciseReportService`, `stock_movements`, `bill_items`, `purchase_items` schemas and writers
- TP preview/commit matchers
- Reversal service, bill cancellation
- All print/excise templates
- Any historical row anywhere

**NO-CODE DESIGN COMPLETE** — all blocking decisions locked 2026-10-06; ready to build when the owner gives the go.
