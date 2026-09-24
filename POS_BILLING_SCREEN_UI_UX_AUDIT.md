# POS Billing Screen — UI/UX + Code Audit

**Scope:** read-only audit of the live POS billing screen (`/pos/table/:tableId`, `/pos/quick/:quickType`). No code changed. Goal: fastest + clearest + lowest-error POS workflow via a layout/interaction recomposition only — zero business-logic changes.

---

## 1. Executive summary

The screen is a three-column workspace inside `AppShell`: **category rail (190px) → product area (flex-1) → bill panel (resizable 200–380px, default 300px)** under a 56px header. The bill panel already has the correct skeleton — a bounded, auto-scrolling items list with a fixed summary below — so the client's "added but can't see it" complaint is **not** a missing scroll container. The real causes are:

1. **Dead feedback animation** — `btn-pulse-active` and `menu-grid-fade` classes have **no keyframes defined anywhere** (only `index.css` exists; grep confirms no definitions). The intended visual pulse on add never fires. The only working feedback is the red qty badge on the tile and the auto-scroll.
2. **Auto-scroll only fires on line-count change** — `useEffect` watches `localCart.length`. Re-adding an existing item (qty+1, the most common bar action) changes no length → no scroll, no highlight, nothing moves. The operator gets zero confirmation in the bill panel.
3. **The fixed summary block grows unboundedly** — after `generatedBillId` is set it stacks: bill-generated banner + khata warning + 5 payment tiles + partial-pay box + customer input + paid/remaining + complete button + eBill/regenerate row. On a short viewport (or 125% Windows scaling) this can consume 60–70% of the panel, leaving a 2–3-row items window.
4. **First-item layout jump** — the entire summary block mounts only when `localCart.length > 0`, so the first add visibly shifts the panel.

Product cards are oversized for a speed POS: ~150px min column, ~110–130px tall card, 24px emoji, 40px round + button, 12px gaps. Roughly 5–6 columns × 4 rows visible on a typical 1366×768 screen — could be 8–10 × 6–7 with compact cards.

---

## 2. Exact current screen/component architecture

```
App.jsx
└─ Route "/" → AuthGuard → AppShell
   ├─ Sidebar (w-56 / 224px, h-screen, fixed left)
   └─ Outlet
      ├─ /tables            → TablesScreen (table grid, context menus, merge/transfer)
      ├─ /pos/table/:tableId → PosScreen  ◄── THIS AUDIT
      └─ /pos/quick/:quickType → PosScreen (takeaway | delivery)

PosScreen.jsx (2,670 lines — all state/handlers live here)
├─ Header (h-14): Back→Tables · table number + floor/seats (+ 2ND BILL chip)
│   · elapsed-time chip · F1 Help · staff name
├─ Main row (flex-1, overflow-hidden)
│   ├─ MenuBrowser (flex-1, min-w-300px)
│   │   ├─ Category rail (w-190px, own scroll): All · 🥃 Bar section · 🍽️ Kitchen section
│   │   ├─ Search bar (p-3, 44px input, clear ✕, scanner indicator)
│   │   ├─ Liquor family pills (only when Liquor cat active, ~90px)
│   │   └─ Items area (flex-1, overflow-y-auto, p-3)
│   │       ├─ search → single-column list rows
│   │       ├─ liquor cat → brand-grouped family cards → LiquorVariationModal
│   │       └─ normal → grid auto-fill minmax(150px,1fr) gap-12px
│   ├─ Resize handle (w-1, drag, persists to localStorage 'samindra_col_widths')
│   └─ CartPanel (width: colWidths.right, 200–380px, default 300)
│       ├─ Identity header (table no / quick type + "+ Custom" + "CURRENT BILL")
│       ├─ Items list (flex-1 overflow-y-auto p-3) — auto-scrolls on length↑
│       │   └─ line cards: name+total row · rate chip + qty stepper row
│       ├─ Summary block (border-t p-4, NOT scrollable, only when cart>0)
│       │   ├─ customer button (quick bill only)
│       │   ├─ discount select + value input
│       │   ├─ totals: food/liquor split → subtotal → discount → taxes → GRAND TOTAL
│       │   ├─ [billed] banner + khata warning + 5 method tiles + partial box
│       │   │   + customer-name/khata input + paid/remaining + COMPLETE PAYMENT
│       │   │   + eBill / Regenerate
│       │   └─ [unbilled] bartender select + Send / eBill / Generate Bill tiles
│       └─ "Last updated Ns" footer
└─ Modals: PayModal (single/split/khata) · CustomerModal · LiquorVariationModal
    · HeldOrdersModal · TableBillsModal (multi-order picker) · EBillModal
    · PaymentSuccessModal · Shortcuts (F1) · price-override popup · ConfirmRegenerate
```

**State ownership:** everything lives in `PosScreen` — `CartPanel`/`MenuBrowser` are presentational (props-only). Cart persistence is the module-level `posCartRegistry.js` (`_cartsByTable`, `_sentQtyByCart`, `_cartStartTime`, `_activeCartTables`, `_billedToastShown`, `_resumeCustomerForm`) so carts survive navigation. `cartStore.js` (zustand) exists but is **not used by this screen** — dead for POS purposes.

---

## 3. Current UI layout map

| Region | Width | Height | Scroll |
|---|---|---|---|
| Sidebar | 224px fixed | 100vh | own |
| POS header | full | 56px fixed | — |
| Category rail | 190px fixed | fills | own `overflow-y-auto` |
| Search bar | flex | ~68px | — |
| Liquor pills | flex | ~90px (conditional) | horizontal |
| Product grid | flex-1 | fills | `overflow-y-auto` |
| Resize handle | 4px | full | — |
| **Bill panel** | **200–380px (def 300)** | fills | **items list only** |
| Bill summary | panel width | **grows with content** | none — pushes items list |

---

## 4. Current product-grid analysis

- **Grid:** `repeat(auto-fill, minmax(150px, 1fr))`, `gap: 12px`, container `p-3`
- **Card:** `p-3` (12px), `rounded-xl`, border; contents: emoji `text-2xl` + `mb-2` → name `13px` bold `line-clamp-2` → optional peg `10px` → price `15px` extrabold amber → absolute 40×40px round amber `+` bottom-right
- **Effective card height:** ~110–130px (name wraps to 2 lines)
- **States:** in-order → green left rail + red qty badge (absolute −top-2 −right-2); liquor → purple left rail; no-price → 50% opacity + NO PRICE chip, hard-disabled; no-stock → 60% + NO STOCK chip, still tappable; keyboard highlight → amber ring
- **Density @1366×768:** menu area ≈ 1366−224−300−4 ≈ 838px → ~5 cols × ~4 rows ≈ **20 products visible**
- **Search mode** switches to single-column rows (~44px each) — already compact
- **Liquor mode** replaces grid with family→brand grouped cards → modal for size pick

## 5. Current billing-panel analysis

Vertical budget at 300px wide, ~712px usable height (768 − 56 header):

| Block | Height (approx) | When |
|---|---|---|
| Identity header | ~45px | always |
| Items list | flex-1 (the remainder) | always |
| Summary: customer btn | ~36px | quick bill only |
| Summary: discount row | ~32px | cart > 0 |
| Summary: totals | ~80–140px | cart > 0 (split adds 2 rows) |
| Summary: billed banner | ~60px | billed |
| Summary: khata warning | ~36px | billed + pending khata |
| Summary: 5 method tiles | ~64px | billed |
| Summary: partial box | ~70px | billed + partial selected |
| Summary: customer input | ~60–200px | billed (khata results expand) |
| Summary: paid/remaining | ~50px | billed + payments exist |
| Summary: COMPLETE PAYMENT | ~48px | billed |
| Summary: eBill/Regenerate | ~36px | billed |
| Summary: Send/eBill/GenBill | ~52px | unbilled |
| Last-updated footer | ~33px | always |

**Worst case (billed + partial + khata results):** summary ≈ 550px+ → items list shrinks to ~80–110px ≈ **1–2 visible lines**.

## 6. Current scrolling/overflow behavior

- Items list: `flex-1 overflow-y-auto` — **bounded and correct**
- Auto-scroll: `useEffect` on `localCart.length` → `scrollTo({top: scrollHeight, behavior:'smooth'})` — fires **only when a new line is added**, not on qty change
- Summary block: **not scrollable**, not height-capped — grows downward, squeezing the items list via flex
- Product grid: own scroll; `scrollIntoView({block:'nearest'})` follows keyboard highlight
- Page itself never scrolls (`h-full overflow-hidden` chain is sound)

## 7. Root cause of "added but can't see it"

**Combination of C + D + E + a dead feedback channel:**

- **(Primary) No per-add feedback in the panel.** `btn-pulse-active` / `menu-grid-fade` are undefined CSS — the tile pulse is a no-op. Re-adding an existing item (qty+1) doesn't change `localCart.length` → auto-scroll doesn't fire → the only change is a number inside a card possibly scrolled out of view. On a busy bar order ("3 more Royal Stag 60") the operator cannot confirm the add without hunting the line.
- **(Secondary) Summary block cannibalizes the items list.** Once billed, the payment stack can leave 1–2 visible item rows; even when auto-scroll fires, the "visible window" is tiny.
- **(Tertiary) First-add layout jump.** Summary mounts only when cart > 0 — the items area shrinks abruptly on the first tap.
- Not the cause: bounded scroll (exists), panel overflow (contained), DOM reorder (none — append-only), IPC lag (cart is local-first, sync is debounced 150ms async).

## 8. Current interaction flow

1. `/tables` → click/right-click table → navigate `/pos/table/:id`
2. PosScreen resolves context → restores cart/order/bill (or shows TableBillsModal if >1 order)
3. Click category rail OR F2/`/` → type search → Enter/click item
4. Item appends to `localCart` → registry write → 150ms debounce → `orders:create`/`replaceItems`
5. Qty via line stepper / tap-qty inline edit / `+`/`−` keys (last line only)
6. `Send` (F4) → KOT delta to kitchen + bar ticket (liquor) — stock NOT consumed here
7. `Generate Bill` (F10, prints) or `eBill` (saves + preview) → `billing:generateBill` (server-side tax, stock consumption, idempotency key)
8. Method tile → `Complete Payment` → pay modal (single/split/khata) → `billing:completePayment`
9. `PaymentSuccessModal` → Print/PDF/WhatsApp/SMS → Done → back to `/tables` (tile flash)

## 9. Click/tap count analysis

| Action | Clicks | Notes |
|---|---|---|
| Add product | 1 | tile tap — optimal |
| Add same again | 1 | qty badge only feedback |
| Liquor item | 4 | cat → family → brand → size modal |
| Qty ±1 | 1 | stepper on line |
| Qty to N | 3 | tap qty → type → Enter |
| Remove line | 2 | − to 0 arms `?`, second tap removes |
| Search add | ~4 | F2 → type → Enter (keyboard: 0 clicks) |
| Discount | 2–3 | select type → type value |
| Generate bill | 1 | F10 or tile |
| Pay (cash, full) | 3 | method → Complete → modal confirm |
| Partial pay | 3–4 | Partial → amount → Record |
| eBill | 1 | + modal close |

## 10. Keyboard workflow analysis

Full cashier keyboard map exists: F2/`/` search · arrows grid nav (real column count via `getComputedStyle`) · Enter add · `+`/`−` last-line qty · Del remove last line · F4 send · F8 hold · F9 pay · F10 bill · Ctrl+T/D quick bills · F1/? help · Esc closes overlays. Listeners registered once, state via `kbRef` — solid pattern. **Gaps:** `+`/`−`/Del only ever touch the *last* cart line — no way to keyboard-select a line; no keyboard path to pick payment method; Enter in pay modal confirms (good).

## 11. Performance/render analysis

- **IPC per keystroke-free:** cart sync debounced 150ms; `tax:compute` IPC on every cart/discount change (fine — local SQLite)
- **`checkPreparable` fires one `recipes:preparable` IPC per food item** on every menu load *and* every window-focus reload — ~100+ IPC round-trips; non-blocking but wasteful (batch candidate, not required for layout work)
- **Grid re-render:** every cart change re-renders all visible tiles (`localCart.find` per tile — O(items×cart), trivial at this size)
- **15s sync** reloads tables + stats — cheap
- `menu-grid-fade` remounts the grid on cat/search change (key change) — full grid re-render per keystroke in search; acceptable but noted
- No virtualization — ~700 menu items in "All" renders ~700 DOM cards; heaviest single view, still OK in Electron but a candidate for cap/virtualize if sluggish

## 12. Screen-space analysis

1366×768 baseline (common POS terminal): sidebar 224 + cart 300 + handle 4 → **menu ≈ 838px**. At 125% Windows scaling effective ≈ 1092×614 → menu ≈ 564px → **3 grid columns**, and the billed-state summary (~550px) nearly equals the 558px content height → items list ≈ **1 row**. This is almost certainly the client's exact scenario.

## 13. Product-card density analysis

Current: ~150px min × ~110–130px, 12px padding, 24px emoji, 40px + button, 12px gaps.
Recommended target: `minmax(110–120px, 1fr)`, card ~64–80px tall — emoji 16px inline (or dropped), name 12px single-line-clamp + size chip, price 13–14px, + button 28–32px or whole-card-tap (already whole-card), gap 6–8px. **≈2× products visible** without hurting tap targets (card itself is the target).

## 14. Billing-panel density analysis

Item line ≈ 75px (two stacked rows). Target: single-row line ~44–52px — name+qty-stepper+total on one row, rate edit via tap on price. Summary: collapse food/liquor split into one line, keep GRAND TOTAL prominent, make the billed payment stack the *only* thing that grows — and cap it.

## 15. New-item visibility analysis

Current: append → smooth-scroll to bottom (new lines only) + dead pulse class + tile badge.
Recommended pattern (no logic change): on every successful add — scroll target line into view (existing line on qty+, bottom on new) + ~600ms background flash on that line (e.g., amber-100 → white) + keep tile badge. Cheap, uses existing refs.

## 16. Responsive analysis

No breakpoints — fixed columns + one resizable panel (200–380px). Min practical width ≈ 224+190+300+200+4 ≈ **918px**; below that the menu area starves. Height is the real constraint: billed-state summary must be capped or scrollable-internal so items never drop below ~3 visible rows at ~600px content height.

## 17. Visual hierarchy analysis

Good: amber = primary action, rails encode food/liquor/custom, totals block is clear. Noise: emoji icons add height without scan value; `rounded-xl` + shadows on every line card; the billed banner duplicates info already in the totals; "Last updated Ns" footer is low-value chrome. Scan path PRODUCT→PRICE and ITEM→QTY→TOTAL works but is padded out.

## 18. Touch/mouse/keyboard analysis

Tap targets: tile = whole card (great); stepper buttons 36px (fine); qty/rate inline edits are mouse-friendly; payment tiles ~56px (fine). Risks: 28px targets would be too small — keep ≥32px; remove-confirm `?` re-arm is good accidental-tap protection; right-click price override is undiscoverable but harmless.

## 19. Business-logic contracts that must be preserved

`cartKey` scheme (table.id | 'takeaway' | 'delivery') · sent-map keys (`line_key || menu_item_id`) · `allow_additional` second-order intent · `idempotency_key` on generateBill · server-side tax via `tax:compute`/`BillingTransactionService` · KOT delta send (never re-sends) · stock consumed at billing only · peg-size liquor consumption · price override lives on cart `unit_price` · cancel-on-empty-cart · multi-order picker on >1 active orders · `samindra_col_widths` localStorage · all IPC signatures (orders.*, billing.*, kot.create, bar.create, menu.*, recipes.preparable, customers.*, tax.compute) · held-order/resume flow · barcode HID buffer (100ms, ≥3 chars + Enter).

## 20. Recommended target UX architecture

Keep the three-column shell. Recompose the bill panel into a strict stack:

```
PANEL HEADER (context + +Custom)        fixed
ITEMS LIST                              flex-1, min-height floor, only scroller
TOTALS STRIP (subtotal/discount/tax/GT) fixed, compact
ACTION ZONE                             fixed, state-driven:
  unbilled → Send / eBill / Generate Bill
  billed   → method tiles + Complete Payment (+ eBill/Regenerate)
```

The action zone swaps content by state instead of stacking — the panel's fixed region stays a constant height per state.

## 21. Recommended target screen geometry

- Header 56px (unchanged)
- Category rail 160–170px (from 190)
- Search bar ~52px (input 36–40px, from 44+padding)
- Bill panel default 320px, range 280–420 (wider default buys single-row lines)
- Product grid `minmax(115px,1fr)` gap 8px

## 22. Recommended product-card dimensions

Height 64–80px · padding 8px · emoji 14–16px inline-start (or none) · name 12px/600 1–2 line clamp · size as 9px chip · price 13px/800 bottom-left · + button 28–32px bottom-right · in-order qty badge retained · rails retained.

## 23. Recommended billing-panel dimensions

Line height 44–52px single row: `[rail] name (flex, truncate) · − qty + · line-total`. Panel header ~40px. Totals strip ~64–90px. Action zone ~120–180px per state. Items list `min-height` enforced ≥ ~140px so ≥3 lines always visible.

## 24. Recommended scrolling model

Items list = sole vertical scroller (unchanged contract). Everything else fixed. If billed-state controls exceed space, the *action zone* gets its own internal scroll — never the whole panel, never the page.

## 25. Recommended new-item feedback behavior

On add: `scrollIntoView` the affected line (new → bottom; existing → that row) + 500–700ms `bg-amber-100` flash fading to white + qty badge bump on tile (exists). Define real keyframes — the current pulse class is dead code.

## 26. Recommended interaction improvements

- Whole-card tap already adds — keep; shrink card, not target
- `+`/`−` keys: extend to "selected cart line" (arrow into panel) — optional, low priority
- Liquor path stays 4 taps (family→brand→size is the business flow) — compact the brand rows instead
- Keep search → Enter → auto-clear + refocus (already excellent)

## 27. What should NOT change

Every contract in §19; routing; `posCartRegistry` keys; IPC; DB; tax/stock/KOT math; payment/khata semantics; the multi-bill picker; TableBillsModal; modals' behavior (only restyle if needed); `TablesScreen`.

## 28. Risks / edge cases

- Single-row cart lines must still host inline name/rate/qty editors (custom lines) — keep edit affordances
- Khata customer search results dropdown inside a capped action zone needs internal scroll
- Partial-pay box + paid/remaining must fit the billed action zone height
- `minmax` change alters `getMenuColumnCount` result — it reads computed style at runtime, so it self-adapts ✓
- Very long item names: truncate + title tooltip
- 125%/150% Windows scaling is the client's likely environment — verify at effective ~1092×614

## 29. Implementation scope

Single-screen recomposition: `MenuBrowser.jsx` (card + grid density), `CartPanel.jsx` (line compaction, fixed action zone, add-flash), `PosScreen.jsx` (panel width default, flash state pass-down, optional rail width). One CSS addition (flash keyframes). No new components required; no store/IPC/DB work.

## 30. Exact files/components likely to change

- `src/components/pos/CartPanel.jsx` — line rows, summary compaction, action-zone split, add-flash + scroll-to-line
- `src/components/pos/MenuBrowser.jsx` — grid `minmax`, card internals, category rail width
- `src/screens/PosScreen.jsx` — `colWidths` default/range, pass `lastAddedKey` prop for flash
- `src/index.css` — add `@keyframes` for line flash (and optionally define or remove dead `menu-grid-fade`/`btn-pulse-active`)

## 31. Exact files/components that should NOT change

`posCartRegistry.js` · `posUtils.js` · all modals' logic (CustomerModal, LiquorVariationModal, TableBillsModal, EBillModal, PaymentSuccessModal, HeldOrdersModal) · `TablesScreen.jsx` · `TableGrid.jsx` · `electron/**` · `services/**` · `database/**` · `App.jsx` routes · `cartStore.js` (unused — leave alone) · `TablesPOS.jsx` (dead file — leave alone).

## 32. Implementation plan

1. `index.css`: add `line-flash` keyframes (and optionally real `btn-pulse-active`)
2. `CartPanel`: compact single-row lines; split summary into fixed totals strip + state-swapped action zone; scroll-to-line + flash on add/qty-change (track by line key, not length)
3. `MenuBrowser`: grid `minmax(115px,1fr)` gap-2; compact card; rail 170px
4. `PosScreen`: default right width 320 (range 280–420); pass last-added line key
5. Verify at 1366×768 and 125% scaling; run `vite build`

## 33. QA plan

- Add new item → line flashes + scrolled into view
- Re-add existing item → qty bumps, line flashes, scrolls into view
- Add 15+ items → only items list scrolls; totals/actions pinned
- Generate bill → action zone swaps; items list still ≥3 rows at 125% scaling
- Partial + khata paths render inside capped zone without overflow
- Keyboard: F2→type→Enter→`+`→F10→F9→Enter full flow unchanged
- Barcode scan add → same flash path
- Multi-bill table → picker → 2ND BILL chip intact
- Right-click price override, custom line, inline rate/qty edits all still work

## 34. Acceptance criteria

- ≥2× products visible vs current at 1366×768
- ≥3 bill lines always visible in every panel state at 1092×614 effective
- Every add produces visible feedback in the bill panel within 100ms
- Zero changes to IPC calls, cart keys, totals, or persisted data (diff-verifiable)
- No new clicks added to any existing flow

---

## FINAL: What is the fastest practical POS layout for the existing HotelBarDost workflow without changing its business logic?

**Keep the current three-column shell — it is already the right architecture.** The fastest practical layout is a *density + feedback* recomposition, not a redesign:

1. **Bill panel becomes a true fixed transaction workspace:** header (fixed) → items list (the only scroller, with a min-height floor of ~3 lines) → compact totals strip (fixed) → a **state-swapped action zone** (fixed height per state: unbilled = Send/eBill/Generate; billed = method tiles + Complete Payment). Today the billed payment stack grows unbounded and crushes the items list — capping it is the single highest-impact fix for the client's complaint.
2. **Compact product cards** (~115px columns, ~70px tall, small inline icon, name+size+price) — roughly doubles visible products; whole-card tap target is preserved so speed increases, not decreases.
3. **Real add-feedback:** define the missing flash animation and trigger scroll-into-view on *every* add (qty bumps included, keyed by line id not list length). This directly closes "added but can't see it."
4. **Widen the bill panel default to ~320px** so single-row item lines fit (name · stepper · total), cutting line height ~40% — more lines visible, faster scanning.

Everything else — cart registry, debounced order sync, server-side tax, KOT deltas, payment/khata/split flows, keyboard map, barcode handling — stays byte-for-byte identical. Estimated scope: 3 files + ~20 lines of CSS.
