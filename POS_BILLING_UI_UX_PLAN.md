# POS Billing Screen — UI/UX Plan (v2, from live screenshot audit)

**Status:** Plan only — no code changes yet.
**Source:** Screenshot of live screen (table G3, billed state) + code re-verification.

---

## 1. What the screenshot proves

| Region | Current | Problem |
|---|---|---|
| Category rail | ~170px | Eats menu width; labels short, could be slimmer |
| Menu grid | 7 cols × ~5 rows, cards ~115px min | Cards still chunky; grid dominates the screen |
| Cart panel | ~320px | Too narrow for billed state |
| Items list | **~4 lines visible** | Payment block (banner + 5 tiles + customer input + Complete + eBill/Regen) consumes ~55% of panel |
| Billed block | ~340px tall | Overshadows the items — the thing the operator actually needs to see |

**Core failure:** when the bill is generated, the items list collapses to ~4 rows. The operator loses sight of what's on the bill exactly when they need to verify it before taking money.

---

## 2. Layout targets (locked geometry)

**Decision: rail stays.** The cart gets its extra width from a denser grid, not from removing the category list. A collapse toggle covers operators who occasionally want the grid wider.

```
┌──────────┬─────────────────────────────┬────────────┐
│ CATS     │  MENU GRID (fluid)          │  CART      │
│ 170px    │  auto-fill minmax(105px)    │  440px     │
│ [⇤]      │  gap 6px                    │  FIXED     │
└──────────┴─────────────────────────────┴────────────┘
        rail collapses to 44px icon strip on toggle
```

- **Category rail:** stays at **170px**, always visible by default — same categories, counts, scroll. New: a **collapse toggle** (⇤) at the rail header shrinks it to a **44px icon strip** (icon + count badge per category, still clickable). State persisted in `localStorage` (`pos_rail_collapsed`). Supports both: operators who want the list keep it; anyone wanting max grid taps once.
- **Menu grid:** `minmax(115px)` → **`minmax(105px, 1fr)`**, gap 8→**6px**, card p-2→**p-1.5**, emoji hidden (rail icons already carry category identity), name 11.5px, price 12.5px, + button 26px. At 1280px: ~4–5 cols expanded rail, ~6 cols collapsed.
- **Cart panel:** 320px → **440px fixed**. Drag-resize handle removed — locked, stable. `colWidths.right` no longer used for this screen.

**Width math (1280px, sidebar 224px → 1056 content):**
rail 170 + cart 440 = 610 → grid **446px** (4 cols). Rail collapsed: grid **572px** (5 cols).

---

## 3. Cart panel — fixed slots, top to bottom

The panel becomes a **fixed-slot column**. Nothing resizes, nothing pushes anything else. Only the items list and the action zone's inner content scroll.

```
┌─ CART PANEL 440px ──────────────┐
│ 1. Context header      44px FIX │  G3 · Garden · 4 seats | +Custom | CURRENT BILL
│ 2. ITEMS LIST      flex-1 MIN   │  ← only region that grows; min-height floor 45%
│    (scrolls internally)         │
│ 3. Totals strip        ~92px FIX│  discount row + subtotal/tax + GRAND TOTAL
│ 4. ACTION ZONE        200px FIX │  state-swapped content, internal scroll
│ 5. Status bar           24px FIX│  Last updated · unsent count
└─────────────────────────────────┘
```

### Slot rules

- **Items list floor:** `min-height: 45%` of panel. At 800px viewport → ~330px ≈ **6–7 lines always visible**, billed or not.
- **Totals strip:** fixed height. Discount select + value inline on one row; subtotal/tax lines 12px; GRAND TOTAL single emphasized row.
- **Action zone:** **fixed 200px**, `overflow-y: auto` inside. Content swaps by state but the box never changes size → zero layout shift when bill is generated.
- **Status bar:** fixed 24px footer.

---

## 4. Action zone — state-swapped, same box

### What's odd today (code audit)

- **Duplicate total** — "Bill Generated ✓ ₹4,655" card repeats the Grand Total rendered ~20px above it in the totals strip. ~70px wasted.
- **Card-in-a-card** — customer name input is wrapped in a padded white card containing a bordered input. ~60px for one field.
- **Heavy tiles** — 5 payment tiles ~64px with `scale-[1.04]` + colored shadows; visually loud for a picker.
- **Vertical sprawl** — banner → tiles → customer card → Complete → eBill/Regen ≈ **340px** stack.
- **Two khata blocks** — pending-warning banner + khata hint text, both conditional, both add height.

### Unbilled state (fits easily in 200px)

- Bartender select (only if liquor in cart) — 32px inline row
- Send / eBill / Generate Bill — 3 tiles, 48px

### Billed state — 5 fixed rows, ~200px total

```
┌─ ACTION ZONE 200px ─────────────┐
│ ✓ Billed · ₹4,655  [⚠ khata]    │ 28px strip — merges banner+total+warning
│ [Cash][UPI][Card][Khata][Split] │ 44px flat tiles, no scale/shadow
│ Customer name (optional)______  │ 32px bare input — no card wrapper
│ [ Complete Payment · ₹4,655 ]   │ 44px primary
│ eBill          |      Regenerate│ 32px ghost row
└─────────────────────────────────┘
```

- **Status strip:** `✓ Billed · ₹{grand}` single line; khata pending warning collapses to an inline `⚠ n` icon with tooltip (was a full banner).
- **Method tiles:** 44px, flat border + tint, selected = solid fill only (drop scale/shadow).
- **Customer input:** bare 32px input, no wrapper card; khata hint becomes 10px caption under input only when khata selected; autocomplete dropdown overlays (absolute) instead of pushing layout.
- **Partial mode:** amount + tender chips row appears in place of customer row (same slot — no extra height); paid/remaining progress merges into the status strip (`✓ Billed · ₹4,655 · ₹2,155 left`).
- **Complete Payment:** 44px primary, shows remaining amount.
- **eBill / Regenerate:** one 32px ghost row.

Net billed block: ~340px → **~200px fixed**, items list keeps its floor.

---

## 5. Stability rules ("locked, not moving")

- **No drag-resize** on the cart column — fixed 440px.
- **Fixed slot heights** for header/totals/action/status — only items list is elastic.
- **State swap, not growth** — billed vs unbilled changes content inside the action zone, never the zone's size.
- **Flash + scroll-into-view stays** — the only intentional motion; 750ms amber flash on the touched line.
- **Grid columns stable** — `auto-fill` means column count only changes on window resize, not per-category.
- **No first-add jump** — totals strip + action zone render as fixed empty-height slots even when cart is empty (or panel shows a single fixed-height empty state).

---

## 6. Implementation checklist (when approved)

| # | File | Change |
|---|---|---|
| 1 | `PosScreen.jsx` | Cart column `width: 440` fixed; remove resize handle + `colWidths.right` usage |
| 2 | `MenuBrowser.jsx` | Rail stays 170px + collapse toggle (44px icon strip, `pos_rail_collapsed` in localStorage); grid `minmax(105px)` gap 6; card p-1.5, hide emoji, name 11.5px, price 12.5px, + btn 26px |
| 3 | `CartPanel.jsx` | Items list `min-height:45%`; totals strip fixed ~92px; action zone fixed 200px `overflow-y-auto`; billed banner+khata warning → 28px status strip; method tiles 44px flat (drop scale/shadow); customer input 32px bare (no card wrapper, autocomplete overlays); partial row reuses customer slot; paid/remaining merges into status strip; eBill/Regen 32px row |
| 4 | `index.css` | No new keyframes needed (flash/pulse already added) |

**Unchanged:** cartKey scheme, sent-map, `allow_additional`, `idempotency_key`, `tax:compute`, KOT delta, all IPC, `posCartRegistry`, modal logic.

---

## 7. Acceptance check

- Billed state shows **≥6 item lines** without scrolling.
- Toggling unbilled→billed causes **zero** movement of items list top edge.
- Menu shows **≥4 columns** at 1280px (rail expanded), ≥5 collapsed; rail toggle persists across reloads.
- Add/qty+1 still flashes + scrolls the line.
