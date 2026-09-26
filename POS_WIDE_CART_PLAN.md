# POS — WIDE CART LAYOUT PLAN (v5)

**Status:** PROPOSED — awaiting approval. No code changed yet.
**Supersedes:** Option-D density pass (shipped) — this is a *proportions* change, not polish.
**Constraint:** zero logic / IPC / modal / workflow changes. Layout + styling only.

---

## 1. Why the screen still "looks the same"

Option-D tightened padding inside the old skeleton. The skeleton never moved:

| Zone | Now (1280px) | Share |
|---|---|---|
| Cart column | 440px fixed | 34% |
| Category rail | 150px | 12% |
| Menu grid | ~690px | 54% |

The cart — where the cashier's eyes and money live — gets a third of the
screen while the menu gets two-thirds. This plan flips that to **50/50**.

---

## 2. Target layout

```
┌──────────────────────────────────────────────────────────────────┐
│  POS header — 48px                                               │
├──────────┬───────────────────────────────┬───────────────────────┤
│          │                               │                       │
│ CATEGORY │      MENU GRID                │   CART / BILL PANEL   │
│ RAIL     │      (compact)                │   (the bill = hero)   │
│ 120px    │      ~500px → 5 cols          │   ~640px (50%)        │
│ (44px    │                               │   bg-gray-50 tint     │
│ collapsed)│                              │                       │
│          │                               │                       │
└──────────┴───────────────────────────────┴───────────────────────┘
```

- **Cart width** — `clamp(520px, 50%, 680px)` replaces fixed 440px.
  - 1280px → 640px · 1024px → 520px (clamped, menu never starves) · 1920px → 680px cap.
- **Rail** — 150 → **120px** expanded (44px collapsed unchanged).
- **Grid** — `minmax(96px, 1fr)`, gap 6, cards stay 56px.
  - 1280: ~5 cols · 1024: 3 cols (4 with rail collapsed).

---

## 3. Cart panel — internal spec (the real redesign)

Panel bg → `bg-gray-50` + `border-l-2 border-gray-300` so the bill reads as
its own workspace against the white menu. White line-rows pop on the tint.

### Zone heights (800px viewport → 688px usable)

| Zone | Height | Notes |
|---|---|---|
| Cart header | 40px | keep; amber underline stays |
| Items list | flex-1, **45% floor kept** | rows 40→**44px** |
| Totals strip | ~64px | **two-column** (see below) |
| Action zone | content-sized, **NO internal scroll** | cap 55% stays as safety |
| Status bar | 24px | keep |

### 3a. Line rows — 44px, real touch targets

- `#` index (w-4) · name **14px** + rate 11px · steppers **30px** · line total **80px** 14px bold.
- All inline editors (name / rate / qty) unchanged — same tap targets, bigger text.

### 3b. Totals strip — two columns

```
┌──────────────────────────────┬──────────────────┐
│ 🍛 Food          ₹1,240      │                  │
│ 🥃 Liquor          ₹860      │   GRAND TOTAL    │
│ Subtotal         ₹2,100      │   ₹2,415  (24px) │
│ Discount           −₹50      │                  │
│ Food GST 5%        ₹62       │                  │
│ Excise 20%        ₹303       │                  │
└──────────────────────────────┴──────────────────┘
```

- Left: breakdown rows (13px). Right: grand total block, amber, **24px**, vertically centered.
- Customer button (quick bill) + discount row move ABOVE this strip, inline where space allows.

### 3c. Action zone — everything visible, zero scroll

**Unbilled** (~92px):
```
[Bartender: select]            ← only when liquor in cart
[ Send (N) ] [ eBill ] [ Generate Bill ]   ← 3 tiles, h-14
```

**Billed** (~170px — fits, no scroll):
```
[ ✓ Billed · ₹2,415 · ₹1,000 left · ⚠2 khata ]   28px strip
[ Cash ][ UPI ][ Card ][ Khata ][ Partial ]      52px tiles
[ Customer name input / partial ₹+tender ] [ COMPLETE PAYMENT ₹2,415 ]
[ eBill ] [ Regenerate ]                          small secondary row
```

- Payment tiles: 5-across, `py-2.5`, icon `w-5` — bigger at 640px.
- Customer input / partial block shares a row with the **big amber Complete
  Payment button** (~240px wide, `py-3`, amount inside).
- Partial mode: amount+tender block takes the left slot (same as today).
- Internal `overflow-y-auto` stays as a safety net but never triggers at ≥768px viewport.

---

## 4. Menu browser — compact spec

- **Rail 120px**: cat rows `px-2.5 py-2`, name 12.5px, count badge kept, section headers kept. Collapsed 44px icon strip unchanged.
- **Grid**: `minmax(96px)` gap 6 → 5 cols at 1280.
- **Cards**: unchanged (56px, 1-line name, badge top-strip, mt-auto price).
- **Search bar / liquor pills**: unchanged (already compact).
- **Auto-collapse suggestion**: below ~1100px window width, rail starts collapsed (optional, flag-guarded).

---

## 5. Overlap & collision fixes (folded in)

- **inOrder badge** — currently `-top-2 -right-2` pokes outside the card into the 6px grid gap and can touch the neighbor card. Move INSIDE: `top-1 right-1`; badge top-strip gets `pr-6` when both present so text never collides.
- **Sticky items header** — already correct (`scroll-mt-8` on rows).
- **Autocomplete** — already opens downward, overlays without pushing layout.
- **Flash scroll** — `scrollIntoView` + `scroll-mt-8` already clears the sticky header.

---

## 6. Visual distinction checklist

- Cart `bg-gray-50` vs menu `bg-white` → instant zone read.
- `border-l-2 border-gray-300` on cart edge (was `border-l border-gray-200`).
- Grand total = biggest number on screen (24px amber block).
- Payment tiles keep per-method brand colors, taller.
- Line rows: colored left rail (amber food / indigo liquor / rose custom) — kept, reads better on gray-50.
- Cart header keeps context tint + amber underline.

---

## 7. Implementation checklist (when approved)

**`PosScreen.jsx`**
- [ ] `CART_WIDTH = 440` → `width: clamp(520px, 50%, 680px)` on the cart column div (drop min/maxWidth constants).

**`MenuBrowser.jsx`**
- [ ] Rail `w-[150px]` → `w-[120px]`; cat row padding/text tightened.
- [ ] Grid `minmax(100px)` → `minmax(96px)`.
- [ ] inOrder badge `top-1 right-1`; badge strip `pr-6` when inOrder.

**`CartPanel.jsx`**
- [ ] Rows → 44px (name 14px, steppers 30px, total col 80px).
- [ ] Totals strip → two-column (breakdown left / grand total right).
- [ ] Billed action zone → compact no-scroll layout (tiles 52px, customer+pay row, small secondary row).
- [ ] Unbilled tiles → `h-14`.
- [ ] Panel bg `bg-gray-50`; line rows stay `bg-white`.

**Verify**
- [ ] `npx vite build` clean.
- [ ] 1280×800: billed + unbilled + partial + khata — no action-zone scroll.
- [ ] 1024×768: menu ≥3 cols, cart clamped 520px.

---

## 8. Explicitly NOT changing

- No logic, state, props, IPC, modals, keyboard shortcuts, or workflows.
- Items 45% floor, sticky header, status strip, flash/scroll behavior — all kept.
- 44px rail collapse + `pos_rail_collapsed` persistence — kept.
