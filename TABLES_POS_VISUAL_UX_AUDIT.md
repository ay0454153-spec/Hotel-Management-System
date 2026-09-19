# T11 — Tables + POS Visual / UX / Navigation Audit

**Type:** Read-only planning audit. No code, DB, route, IPC, CSS, or migration changes were made.
**Date:** 2026-09-18 · **Scope:** `TablesScreen` → `PosScreen` workflow + 28 requested tables (Z1–4, G1–10, H1–10, P1–4 — **not created**).

---

## 1. Executive Summary

The current implementation is structurally sound: `TablesScreen` (grid + quick-bill) → `PosScreen` (menu + cart) with cart state in `posCartRegistry`. The data model already supports everything the client asked for — `floor_name` is a free-text grouping column, `capacity` exists, and tables can be added via the existing UI. **Z/G/H/P can be represented as `floor_name` groups with zero schema changes.**

The two biggest UX wins available:

1. **Hide the global sidebar on `/pos/*` routes** — trivially feasible (`AppShell` renders `<Sidebar/>` unconditionally; one `location.pathname.startsWith('/pos/')` check). Frees 224px.
2. **Move category pills to a left rail** — the prod DB has ~26 visible category pills (14 food + 6 misc + 4 client liquor cats + All + Liquor); the horizontal strip already scrolls. A vertical rail is the correct fix.

**Discovered data inconsistency (flag, don't fix):** liquor items in family-named categories (Beer/Gin/Rum/Vodka/Whisky/Wine ≈ 152 items) are hidden from the pill strip AND from the Liquor tab (which only reads `category_id = Liquor`, 44 items). They are reachable only via "All" or search. Client confirmation needed on intended behavior.

## 2. Current Table Architecture

| Concept | Implementation | File | Recommendation |
|---|---|---|---|
| Table identity | `tables.id` INTEGER PK — used by orders, carts, transfers | `database/schema.js:49` | Keep. Never expose; cart keys depend on it |
| Table name | `table_number` TEXT UNIQUE — free text ("T-01", "11", "Z1" all valid) | schema.js:51 | Keep. Z1/G1/etc. fit directly |
| Capacity | `capacity` INT default 4; seat presets 2/4/6/8/10 in UI | schema.js:52, TablesScreen.jsx:547 | Keep |
| Status | CHECK: `available/occupied/billing/reserved`; code also references `inactive` (unreachable via CHECK — dead state) | schema.js:53, tables.js:39 | Keep 4 real states; note `inactive` is dead code |
| Grouping | `floor_name` TEXT default 'Ground Floor' — **free text, no floors table** | schema.js:54 | Use for Z/G/H/P groups |
| Ordering | `ORDER BY floor_name, table_number` — **string sort** ('G10' < 'G2') | tables.js:27 | Needs natural sort or zero-padded names |
| Status projection | `getAll` derives status from latest open/held/billed order; `reserved`/`inactive` treated as manual | tables.js:38-55 | Keep — drives tile state |
| CRUD | add/update/delete/setStatus/forceReset via IPC + context menu | tables.js:65-151, TablesScreen.jsx:738+ | Keep; add-table is one-at-a-time |
| Transfer | `orders.transfer` or manual status flip + cart move | TablesScreen.jsx:258-296 | Keep — cart keys must follow table.id |
| Floors list | `tables:getFloors` returns DISTINCT floor_name — **exists but unwired** | tables.js:153 | Wire for group tabs |

**Answers:** "Ground Floor" is already the default `floor_name`. Tables belong to exactly one group (single column). Ordering is not configurable (string sort). `table_number` IS the display name (no separate name field). Capacity is stored. `table.id` is relied on by carts/orders/transfers. Tables can be added via existing UI (Add Table modal), one at a time.

## 3. Current Tables UI Audit

`TablesScreen.jsx` + `TableGrid.jsx`:

- **Header:** TopBar "Tables & POS" + Refresh + Shift History icon.
- **Stats strip:** Today total/bills + 🟢free 🔴busy 🟡bill counts + low-counter alert → `/bar-stock`.
- **Toolbar:** Add Table (full-width amber) + tiles/list toggle (`localStorage samindra_pos_view_mode`).
- **Quick Bill:** two cards (Takeaway/Delivery) at top of scroll area, show running item count + total.
- **Grid:** `grid-cols-3` fixed, tiles `minHeight:80px`, grouped by `floor_name` with area headers (name + count + running value).
- **Tile content:** name (14px bold) → divider → "N ITEMS" or "N seats · status" → BILL READY badge → amount (13px) → elapsed time (10px, only when local cart exists).
- **List mode:** dot + name + status + items/amount.
- **Context menu:** right-click → Edit / Transfer / Delete / Reset.

**Slowdowns identified:**
- Fixed 3 columns wastes width on 1440/1920 (huge cards) and crowds 1366.
- Status shown as colored fill + tiny text; "N seats · available" mixes two facts in one 11px line.
- Elapsed time only shows for local carts (not for orders created elsewhere) — inconsistent.
- No search — with 40 tables (12 + 28), scanning is linear.
- Area headers exist but no group filter — all groups always render; with 4 groups the operator scrolls.
- Add Table occupies prime toolbar space though it's a rare (manager) action.

## 4. New Table Requirement Analysis

Requested: Z1–Z4, G1–G10, H1–H10, P1–P4 (28 total).

The data model has **no floors/areas/sections table** — only `floor_name` free text. Z/G/H/P are therefore **table groups via `floor_name`**, not physical floors (unless client says otherwise). Least-invasive representation:

| Group | `floor_name` value | `table_number` | Capacity | Confirmation needed |
|---|---|---|---|---|
| Z | `'Z'` | Z1–Z4 | 4 (default) | What does Z mean? (zone? garden?) |
| G | `'G'` | G1–G10 | 4 | Likely Ground floor hall |
| H | `'H'` | H1–H10 | 4 | Likely Hall/upper |
| P | `'P'` | P1–P4 | 4 | Likely Private/Party rooms |

**Ordering caveat:** `ORDER BY table_number` is string sort → G1, G10, G2… Recommend either zero-padded names (G01–G10) or a UI-level natural sort (preferred — no data constraint). **Client confirmation required** on group meaning + capacities.

## 5. Proposed Table Grouping

Use `floor_name` as the group key (already drives `areaGroups` in TablesScreen.jsx:306). Render group tabs fed by `tables:getFloors` (existing, unwired):

`[ All ] [ Ground Floor ] [ Z ] [ G ] [ H ] [ P ]`

- "All" = current grouped view (default).
- A selected group filters the grid to that `floor_name`.
- Group tab shows `n tables · m running` badge.
- No schema change; groups appear automatically when tables with that `floor_name` exist.

## 6. Proposed Tables Screen Wireframe

```
┌──────────────────────────────────────────────────────────────────────┐
│ TopBar: Tables & POS        [Shift 🕐] [Refresh]                       │
├──────────────────────────────────────────────────────────────────────┤
│ [All][Ground Floor][Z][G][H][P]   🔍 Search table…      [+ Add Table]  │
│ 🟢 24 free · 🔴 8 busy · 🟡 3 billing · Today ₹18,400 · 22 bills      │
├──────────────────────────────────────────────────────────────────────┤
│ QUICK BILL                                                           │
│ [ 🛍 Takeaway          ] [ 🛵 Delivery          ]                     │
│   New order              3 items · ₹640                               │
├──────────────────────────────────────────────────────────────────────┤
│ G — 10 tables · 3 running ₹4,120                                      │
│ ┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐    │
│ │ G1     │ │ G2     │ │ G3     │ │ G4     │ │ G5     │ │ G6     │    │
│ │ 4 seat │ │ 5 items│ │ 4 seat │ │ 2 items│ │ 4 seat │ │ 4 seat │    │
│ │ FREE   │ │ ₹2,300 │ │ FREE   │ │ ₹840   │ │ FREE   │ │ FREE   │    │
│ │        │ │ 18 min │ │        │ │ 6 min  │ │        │ │        │    │
│ └────────┘ └────────┘ └────────┘ └────────┘ └────────┘ └────────┘    │
│ ...                                                                  │
└──────────────────────────────────────────────────────────────────────┘
```

## 7. Table Card Design

```
Available:                Occupied:                 Billing:
┌──────────────────┐      ┌──────────────────┐      ┌──────────────────┐
│ G1          ○    │      │ G4          ●    │      │ H2          ◐    │
│ 4 seats          │      │ 5 items          │      │ 7 items          │
│                  │      │ ₹2,300.00        │      │ ₹3,140.00        │
│ FREE             │      │ 18 min           │      │ BILL READY 42min │
└──────────────────┘      └──────────────────┘      └──────────────────┘
```

- **Name:** largest text on card (≥16px, extrabold) — primary scan target.
- **Status:** text badge (FREE/OCCUPIED/BILL READY/RESERVED) — not color alone.
- **Amount:** second-largest, bold, tabular feel (₹2,300.00).
- **Items + elapsed:** secondary line, only when occupied.
- **Seats:** tertiary, only when free.

## 8. Table Status Visual System

Existing states (schema CHECK): `available`, `occupied`, `billing`, `reserved`. (`inactive` exists in code but is unreachable — treat as dead.)

| State | Fill | Border | Badge | Non-color cue |
|---|---|---|---|---|
| Available | white | gray-200 | "FREE" gray text | hollow ○ icon, no amount |
| Occupied | red-600 | red-800 | "N items" white | filled ●, amount + timer |
| Billing | yellow-500 | yellow-700 | "BILL READY" | ◐ icon + badge (already exists) |
| Reserved | blue-600 | blue-800 | "RESERVED" | distinct icon |

Keep existing `TABLE_STATUS_COLORS` tokens (`posUtils.js:60`). Add: status **word** always visible (currently only "BILL READY" is a badge; occupied relies on red fill alone), and elapsed time for **all** occupied tables (use `order_created_at` — already returned — not just local-cart start time).

## 9. Current POS UI Audit

`PosScreen.jsx` layout (line 1553+):

- **Header (56px):** ← Tables · table_number + floor/seats (or quick-bill type + customer) · staff name.
- **Body:** `[menu flex-1] [1px resize grip] [cart colWidths.right 200–380px, default 240]`.
- **MenuBrowser:** search (44px) → quick-add row → **horizontal category pills** → liquor family pills (when Liquor active) → `grid-cols-3` item grid.
- **CartPanel:** items → customer (quick bill) → discount → totals (food/liquor split, GST, grand total) → payment methods (post-bill) → actions (Send KOT / Save / Held / Generate Bill / Pay).
- **Keyboard:** F2/`/` search · arrows grid nav (**hardcoded ±3 = 3 columns**) · Enter add · +/- qty · Del remove · F4 KOT · F8 hold · F9 pay · F10 bill · F1/? shortcuts · Ctrl+T/D quick bill · barcode HID listener.

**Issues:**
- Global `w-56` sidebar consumes 224px of a billing workspace.
- ~26 category pills overflow horizontally — scrolling strip hides categories.
- Item grid fixed `grid-cols-3`; arrow nav assumes 3.
- Cart default 240px is tight for item rows + totals + payment grid.
- Liquor browsing gap (§1) — family-cat items unreachable except All/search.

## 10. Proposed POS Wireframe

```
┌────────────────────────────────────────────────────────────────────────┐
│ ← Tables │ G4 · G · 4 seats          🔍 Search… (F2)        Staff: Ram │
├──────────┬──────────────────────────────────────────┬──────────────────┤
│ CATEGORIES│ MENU                                    │ CURRENT BILL     │
│ All (776) │ [Liquor families row when Liquor active]│ G4 · 4 seats     │
│ 🥃 Liquor │ ┌─────┐ ┌─────┐ ┌─────┐ ┌─────┐        │ ──────────────── │
│  (44)     │ │item │ │item │ │item │ │item │        │ Bacardi 375ml    │
│ Starters  │ │ ₹760│ │ ₹120│ │ ₹340│ │ ₹90 │        │ − 1 +    ₹760.00 │
│  (30)     │ └─────┘ └─────┘ └─────┘ └─────┘        │ Blenders 180ml   │
│ Main…     │ ┌─────┐ ┌─────┐ ┌─────┐ ┌─────┐        │ − 2 +  ₹1,340.00 │
│  …        │ │item │ │item │ │item │ │item │        │ ──────────────── │
│ (scrolls) │ └─────┘ └─────┘ └─────┘ └─────┘        │ Subtotal ₹2,100  │
│           │                                       │ GST       ₹105   │
│           │                                       │ TOTAL  ₹2,205.00 │
│           │                                       │ [Send KOT (2)]   │
│           │                                       │ [Save] [Held]    │
│           │                                       │ [GENERATE BILL]  │
└──────────┴──────────────────────────────────────────┴──────────────────┘
```

Three zones: **left rail** (categories, ~180–200px), **center** (search + menu), **right** (cart, keep resizable 200–380). No global sidebar.

## 11. Category Rail Design

Prod data: ~26 visible categories (14 food + BEVERAGES/THALI/VEG RICE/SNACKS/ROTI-NAAN/CIGARETTES + Liquor + Strong Beer/Scotch/Breezer/Mild Beer). Too many for a horizontal strip; fits a rail.

**Recommendation: Option C — icon + label + count** (icons already exist: `categories.icon` emoji column — no new icon system needed).

- Rail width ~180–200px, `overflow-y-auto`, independent scroll (stable while menu scrolls).
- Row: `{icon} {name}` left, `({count})` right — label 13px semibold, count 11px gray.
- Active: filled amber-50 bg + amber left border + bold (mirrors existing pill semantics).
- "All" pinned at top with total count.
- Order = existing `sort_order` (do not hardcode names).
- **Liquor stays one rail entry**; family sub-nav (Whisky/Rum/…) remains a horizontal row inside the center area — it's a second-level filter, not a category.
- Scales to 40+ categories via rail scroll; no collapse needed yet.

## 12. Menu Design

- Keep `MenuBrowser` item cards; grid becomes responsive (`repeat(auto-fill, minmax(150px,1fr))`) instead of fixed 3 — **must update arrow-nav step from hardcoded 3 to computed column count** (P0 risk).
- Food card: icon, name (13px bold, 2-line clamp), price (15px extrabold amber), + button (40px). Keep NO PRICE/NO STOCK badges, in-order count badge, green left border.
- Liquor: keep brand→variation modal flow (`LiquorVariationModal`) — do not redesign. Sizes already shown as `{peg_size_ml}ml` / "Bottle" rows sorted by ml — keep; optionally emphasize size text (it's the discriminator).
- Keep quick-add row and scanner indicator in the search block.

## 13. Cart / Billing Design

Keep `CartPanel` structure — it's already correct: items scroll, summary pinned below. Recommendations:

- Cart column default width 240→**~300px** (fits qty steppers + line total without crowding); keep 200–380 resize + `samindra_col_widths` persistence.
- Item rows stay compact (name / rate / −qty+ / line total) — already good.
- Grand total row already strongest (16px amber on amber-50) — keep hierarchy.
- Action order preserved: Send KOT → Save/Held → Generate Bill → (post-bill) Regenerate → Complete Payment. Do not reorder — matches operator flow.
- Table identity: keep header context; **also render table number at top of cart panel** so the bill itself is self-labeled (cart isolation cue, §17).

## 14. Search Design

- **Placement:** keep search at top of the center menu column (current position is correct — it's scoped to items, not global).
- Move it into the compact POS header row (right of table context) only if header space allows; otherwise keep the dedicated 44px row — **do not shrink it**, it's the primary keyboard path (F2/`/`).
- Behavior preserved: searches `name`, `category_name`, `liquor_family` across all items regardless of active category; clear button; placeholder switches for liquor context.
- Keep quick-add row beneath search (unchanged).

## 15. POS Header Design

Keep the existing 56px compact header — it already shows the right context. Minor additions:

- `[← Tables] [G4 · G · 4 seats] [elapsed timer when occupied] … [staff] [F1 shortcuts]`
- Add elapsed-time chip for occupied tables (same data as tile).
- Add a subtle shortcuts hint ("F1 help") — the overlay exists but is undiscoverable.
- No global nav in this header — sidebar is hidden (§18).

## 16. Quick Bill Design

- Keep the two quick-bill cards at the top of the Tables grid (Takeaway/Delivery) — correct placement, they're table-less orders.
- In POS, quick bills already show type + customer in the header and the customer button in the cart — keep.
- Visual: keep icon + label + running total; add the same status language as tables (running = occupied treatment) for consistency.
- Ctrl+T / Ctrl+D shortcuts unchanged.

## 17. Table → POS Navigation & Cart Isolation

Flow (verified): `TablesScreen` tile click → `navigate('/pos/table/' + table.id)` → `PosScreen` resolves `selectedTable` from `tables:getAll` → `getCartKey(selectedTable, quickBill)` = `table.id` (number) or `'takeaway'/'delivery'` (string).

**Invariants (DO NOT CHANGE):**
- `_cartsByTable[cartKey]`, `_sentQtyByCart[cartKey]`, `_cartStartTime[cartKey]`, `_activeCartTables` — keyed by `table.id`.
- Sent-map line key = `line.line_key || line.menu_item_id`.
- `_resumeCustomerForm` for held-order resume.
- Transfer moves cart between table ids — keys must stay `table.id`.

**UI requirement:** the cart panel must always display its cartKey's table identity (name + group) so two open tables can't be confused. Any redesign must keep `getCartKey`/`getLineKey` as the single source.

## 18. Sidebar Behavior

`AppShell` renders `<Sidebar/>` unconditionally for all `/` routes (App.jsx:141). Hiding it on POS is trivially feasible:

- Condition: `location.pathname.startsWith('/pos/')` → skip `<Sidebar/>`.
- `/tables` keeps the sidebar (it's a navigation hub, not a billing workspace) — or hide it too for consistency; recommend **hide on `/pos/*` only** so Tables retains global nav.
- No route changes, no guard changes — purely conditional render in `AppShell`.
- Escape path back is the existing `← Tables` button + browser-style nav; sidebar users lose nothing (they return via Tables).

## 19. Visual Design System

Existing tokens (`index.css` `:root` + `tailwind.config.js`):

- Font: Inter (300–800) + JetBrains Mono for bill numbers.
- Colors: `--amber #F59E0B` (primary), `--green`, `--red`, `--blue`, `--orange`, `--purple`, gray scale; amber ramp extended in tailwind config.
- Status colors already mapped in `posUtils.js` (`TABLE_STATUS_COLORS`/`TEXT`) and `LIQUOR_FAMILY_META`.
- Safelist already covers needed utilities — a redesign stays within existing classes.

**Typography hierarchy (recommended):**

| Element | Size / weight |
|---|---|
| Table name (tile) | 16px extrabold |
| Bill amount | 14–15px bold |
| Section headers (group, rail) | 10–11px extrabold uppercase tracking |
| Item name | 13px bold |
| Item price | 15px extrabold amber |
| Secondary meta (seats, items, time) | 10–11px semibold gray |
| Grand total | 16px extrabold amber |

## 20. Visual Distinction Plan

| Importance | Element | Treatment |
|---|---|---|
| 1 (primary) | Table name, grand total, Generate Bill / Pay | Largest, extrabold, amber/solid fill |
| 2 | Bill amount, item price, Send KOT | Bold, colored accent |
| 3 | Status badges, category labels | Semibold, badge/chip |
| 4 | Seats, item counts, elapsed, staff | Regular/small, gray |

Rule: color is never the only signal — every status also carries a text badge and/or icon (§8).

## 21. Keyboard-First UX

Existing shortcuts must all survive. Impact of proposed changes:

| Shortcut | Risk |
|---|---|
| Arrow grid nav (±3) | **P0** — hardcoded 3-column step breaks if grid becomes responsive. Must compute columns from rendered grid (e.g. `Math.floor(gridWidth / cardWidth)` or read computed `grid-template-columns`). |
| F2/`/` search, Enter add, +/- qty, Del | Safe — unchanged |
| F4/F8/F9/F10, Ctrl+T/D, F1/? | Safe — unchanged |
| Barcode HID listener | Safe — unchanged |
| Category rail | Add optional ↑/↓ rail nav later; not required for parity |

## 22. Accessibility / Operator Speed

- Touch targets: item + button 40px, qty steppers 36px (w-9/h-9) — adequate; keep ≥36px.
- Contrast: occupied red-600/white, billing yellow-500/white — acceptable; ensure status text badges meet contrast on fills.
- Focus: search autofocus + F2 return; modals already trap focus (Modal.jsx).
- Speed: category rail removes horizontal-scroll hunting; group tabs remove linear scan of 40 tables; search on Tables screen (new) gives direct jump.
- Elapsed time on all occupied tiles aids prioritization without opening orders.

## 23. Do Not Change

- `posCartRegistry` key scheme (`table.id` / `'takeaway'`/`'delivery'`) and sent-map keys.
- `tables` schema, IPC handlers, status derivation logic.
- Billing/payment/tax/excise/KOT/stock/peg logic and IPC.
- `orders.transfer` semantics.
- Keyboard shortcut set (only fix the column-count computation).
- `LiquorVariationModal` brand→size flow.
- `samindra_col_widths`, `samindra_pos_view_mode` persistence keys.

## 24. Current vs Proposed

| Area | Current | Proposed |
|---|---|---|
| Sidebar on POS | Always visible (224px) | Hidden on `/pos/*` |
| Table grouping | All groups stacked, headers only | Group tabs (All + per-floor) via `getFloors` |
| Table grid | Fixed 3 cols, 80px tiles | Responsive auto-fill, larger tiles |
| Table status | Color fill + tiny text | Color + text badge + icon + elapsed |
| Table search | None | Filter box in toolbar |
| Categories | Horizontal pills (~26, scrolls) | Left rail, icon+label+count |
| Item grid | Fixed 3 cols | Responsive auto-fill |
| Cart width | 240px default | ~300px default, same resize range |
| Cart identity | Header only | Header + cart-panel label |
| Liquor nav | Liquor tab + family pills | Same (rail entry + family row) |

## 25. Z/G/H/P Implementation Plan

1. **Confirm with client:** meaning of Z/G/H/P, capacities per group, whether "Ground Floor" T-01…T-11 stay or get renamed.
2. **Add tables** via existing Add Table modal (or a one-time bulk script — user decision): `floor_name` = 'Z'/'G'/'H'/'P', `table_number` = Z1…P4, capacity per confirmation.
3. **Ordering:** implement natural sort for `table_number` in `tables:getAll` (or zero-pad names) — otherwise G10 sorts before G2.
4. **UI:** group tabs appear automatically once `floor_name` values exist (§5).
5. No schema/IPC changes required for the tables themselves.

## 26. Implementation Phase Plan

| Phase | Work | Risk |
|---|---|---|
| P1 | Hide sidebar on `/pos/*`; responsive table grid + status badges + elapsed; Tables search + group tabs | Low — presentational |
| P2 | Category rail (icon+label+count); responsive item grid **with arrow-nav column fix**; cart width default 300 + cart identity label | Medium — arrow-nav computation |
| P3 | POS header polish (elapsed chip, F1 hint); quick-bill status parity; typography pass | Low |
| P4 | Z/G/H/P table creation (after client confirmation) + natural sort | Low — data only |

Each phase is independently shippable; P1 delivers the largest speed win.

## 27. Risk Audit

| Risk | Severity | Mitigation |
|---|---|---|
| Arrow-nav ±3 breaks on responsive grid | **P0** | Compute column count at runtime; regression-test keyboard nav |
| Cart-key coupling (`table.id`) broken by refactor | **P0** | Keep `getCartKey`/`getLineKey` single source; no key changes |
| String sort puts G10 before G2 | **P1** | Natural sort in `getAll` or zero-padded names |
| `inactive` status referenced but unreachable (CHECK) | **P1** | Treat as dead code; don't surface in UI |
| Liquor family-cat items hidden from browse | **P1** | Flag to client; decide whether rail should include family cats or Liquor tab should aggregate |
| `floor_name` free-text → typos create stray groups | **P2** | Constrain Add-Table floor input to existing floors + explicit new-group option |
| Add-table is one-at-a-time (28 tables tedious) | **P2** | Bulk-add UI or one-time script (user decision) |
| Sidebar hidden strands users | **P3** | `← Tables` button + Esc path already exist |
| `samindra_col_widths`/`view_mode` keys lost | **P3** | Preserve keys |
| Search on Tables adds state | **P3** | Local filter only, no IPC |

## 28. Final Recommendation

Proceed with **P1 first** (sidebar hide + table grid/status/search/group tabs) — highest operator-speed gain, lowest risk, no data changes. Then **P2** (category rail + responsive item grid) with the arrow-nav fix treated as a hard requirement. Create Z/G/H/P tables only after client confirms group meanings and capacities. All work is presentational except the optional natural-sort tweak in `tables:getAll`.
