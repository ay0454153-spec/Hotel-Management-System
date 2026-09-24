# HOTELBARDOST POS — OPTION D LAYOUT AUDIT

**Scope:** read-only UI/UX audit + layout reorder plan for the POS/billing screen.
**Rule:** every feature, button, process, calculation and behaviour stays. Only position, size, grouping, spacing, hierarchy, visual treatment, scrolling and layout relationships may change.
**Baseline:** code as of the v4 locked-layout pass (cart 440px fixed, collapsible rail, 200px action zone, 45% items floor).

---

## 1. Current POS architecture

- **Route:** `/pos/table/:tableId` and `/pos/quick/:quickType` → `src/screens/PosScreen.jsx` (~2,617 lines). `TablesPOS.jsx` is dead code (not routed).
- **State ownership:** `PosScreen` owns everything — cart (`localCart`), bills, payments, modals, scanner buffer, keyboard nav. Children are presentational.
- **Render tree:**
  ```
  PosScreen
  ├─ Header (56px, fixed)
  ├─ flex row
  │  ├─ MenuBrowser (flex-1, min-w 300px)
  │  │  ├─ Category rail (170px / 44px collapsed)
  │  │  └─ Center: search bar → liquor family pills (conditional) → item grid (scroll)
  │  └─ CartPanel (440px fixed)
  │     ├─ Context header (44px)
  │     ├─ Items list (flex-1, min-height 45%, scrolls)
  │     ├─ Summary block (max-height 55%)
  │     │  ├─ Totals strip (natural height)
  │     │  └─ Action zone (200px fixed, internal scroll)
  │     └─ Status bar (~33px)
  └─ Modals (9) + price-override popup
  ```
- **Persistence:** `posCartRegistry` module state (`_cartsByTable`, `_sentQtyByCart`, `_activeCartTables`, …) survives navigation; `localStorage` keys: `pos_rail_collapsed` (live), `samindra_col_widths` (now stale on this screen — only dead `TablesPOS` reads it).
- **IPC:** all via `window.api.*` — `menu.getItems/findByBarcode`, `tables.getAll`, `orders.*`, `billing.generateBill/cancelBill/getBilledOrder`, `customers.*`, payments ledger, KOT. Server-side totals are authoritative (`BillingTransactionService.generateBill`).

## 2. Complete current UI inventory

### Top / global (header, 56px)

| Element | Component | Location | Purpose | Interaction | Move/Resize | Prominent |
|---|---|---|---|---|---|---|
| ← Tables | PosScreen | header left | back to table map | click → `/tables` | movable | medium |
| Table number / quick-bill label | PosScreen | header left | context identity | none | movable | **high** |
| `2ND BILL — SEPARATE` chip | PosScreen | header left | multi-bill indicator | none | movable | high when present |
| Floor · seats / customer line | PosScreen | header left | context detail | none | movable | medium |
| Order age chip | PosScreen | header right | elapsed since order | none | movable | low |
| F1 Help | PosScreen | header right | shortcuts modal | click / F1 / `?` | movable | low |
| Staff name | PosScreen | header right | cashier identity | none | movable | low |

No sidebar/branding/notifications on this screen — the app shell supplies those outside `PosScreen`.

### Table context (cart header, 44px)

| Element | Component | Purpose | Interaction |
|---|---|---|---|
| Table no / Takeaway / Delivery | CartPanel | bill identity | none |
| Floor · seats / customer name | CartPanel | context subline | none |
| `+ Custom` | CartPanel | blank custom line | click → inserts editable line |
| `CURRENT BILL` label | CartPanel | zone label | none |
| Quick-bill customer button | CartPanel (totals strip) | customer modal | click → `CustomerModal` |

### Product area (MenuBrowser)

| Element | Purpose | Interaction | Keyboard |
|---|---|---|---|
| Category rail (170px) | All + Bar/Kitchen sections, counts | click → filter | — |
| Rail collapse toggle | 170↔44px icon strip | click, persisted | — |
| Search input | name/barcode search | typing filters | F2, `/` focus |
| Scanner indicator | "Barcode scanner active" pill | passive | HID keystrokes |
| Liquor family pills | family filter + counts | click | — |
| Product card | icon(removed)/name/peg/category/price/+ | click → add; right-click → price override | arrows + Enter |
| In-order qty badge | red circle, qty in cart | passive | — |
| NO PRICE / NO STOCK badges | availability | NO PRICE blocks add | — |
| Liquor brand rows | grouped by family→brand | click → `LiquorVariationModal` | — |
| Search results list | compact rows | click → add | arrows + Enter |

### Current bill (CartPanel)

| Element | Purpose | Interaction |
|---|---|---|
| Items header (`Items · N lines`, qty) | bill shape | none |
| Item row | name/rate/qty/total | see below |
| — name | item identity | custom lines: click → inline rename |
| — rate (`₹x each` / `Set price`) | unit price | click → inline edit |
| — qty stepper `− qty +` | quantity | click; qty click → inline edit; `−` at 1 → confirm `?` |
| — line total | amount | none |
| — unsent dot | KOT pending | passive |
| — left rail color | amber food / indigo liquor / rose custom | passive |
| Discount select + value | none/%/fixed | change → recompute |
| Food / Liquor split | tax base split | passive (only when both present) |
| Subtotal / Discount / Food GST / Excise | tax lines | passive |
| GRAND TOTAL | headline | passive |
| Status strip `✓ Billed · ₹ · ⚠khata` | billed state | passive |
| 5 method tiles | Cash/UPI/Card/Khata/Partial | click → select |
| Partial panel | amount + tender chips + Record | input + click |
| Customer name input | khata/customer link | typing → autocomplete overlay |
| Complete Payment | primary | click → pay modal / record |
| `Split across methods…` | split mode | click → pay modal split |
| eBill / Regenerate (billed) | preview / void+rebill | click; Regenerate → confirm dialog |
| Send / eBill / Generate Bill (unbilled) | KOT / save+preview / save+print | click; F4/F10 |
| Bartender select | liquor KOT routing | change (only when liquor in cart) |
| Last updated footer | sync age | passive |

### Modals / drawers (all in PosScreen)

| Modal | Trigger | Contents |
|---|---|---|
| Record Payment | Complete Payment / F9 | total/paid/remaining, 4 method chips, amount input, UPI QR (`SplitUpiQr`), split editor (≤4 rows, allocation bar), khata mode, payments ledger |
| CustomerModal | customer button / khata | name/phone/address, search, groups, history, permit fields |
| LiquorVariationModal | brand row | peg sizes + stock left → add |
| Price-override popup | right-click card | new price → Apply (this bill) / Set Menu Price |
| HeldOrdersModal | F8 flow / `loadHeldOrders` | held list → resume |
| ConfirmDialog | Regenerate | void + regenerate confirm |
| EBillModal | eBill | read-only bill preview |
| TableBillsModal | table with >1 active order | order picker + New Order |
| PaymentSuccessModal | bill completed | total + Print/PDF/WhatsApp/SMS |
| Shortcuts modal | F1 / `?` | key list |

## 3. Current component tree

Covered in §1. Files: `PosScreen.jsx` (owner), `components/pos/MenuBrowser.jsx`, `components/pos/CartPanel.jsx`, `components/pos/{LiquorVariationModal,PaymentSuccessModal,TableBillsModal,HeldOrdersModal,CustomerModal,EBillModal,SplitUpiQr}.jsx`, `components/{Modal,EmptyState,Toast}.jsx`, `components/shared/Button.jsx`, `components/pos/posUtils.js`, `store/{posCartRegistry,cartStore}.js`.

## 4. Current feature/button inventory

Every control in §2 plus: barcode scanner (HID), keyboard shortcuts (13), right-click price override, inline name/rate/qty editing, multi-bill (2nd bill chip + picker), held orders (F8), partial/split/khata payments, UPI QR, bill share (print/PDF/WhatsApp/SMS), regenerate, bartender routing, custom lines, customer groups/history/permits.

## 5. Current user workflows (traced)

- **Add product:** card click → `handleAddToCart` → guards (context, price>0, billed block) → `setLocalCart` append or qty+1 → `setLastAdded` (flash + scroll-into-view) → toast → search cleared+refocused → `cartsByTable` ref updated → `activeCartTables` marked.
- **Change qty:** stepper/inline/`+`/`-` keys → `handleUpdateQty` → qty±1 (min 1 via confirm) → `setLastAdded` flash.
- **Delete item:** `−` at qty 1 → `?` confirm → second click removes; or Del/Backspace removes last line. No modal.
- **Customer:** quick-bill button or khata → `CustomerModal` → search/select/create → `orders.updateCustomer` if order exists, else rides on `orders:create`.
- **Discount:** select type + value in totals strip → local recompute; server recomputes at billing.
- **Payment:** billed state → method tile → Complete → pay modal (single/split/khata) → `payments` rows → completes when covered → `PaymentSuccessModal` → navigate to `/tables` with flash.
- **KOT:** Send tile / F4 → `handleSendToKitchenBar` → delta vs `sentMap` → KOT print jobs (kitchen/bar split, bartender routing).
- **eBill:** unbilled → save bill + `EBillModal` preview (no print); billed → preview only.
- **Print:** Generate Bill (F10) → `billing:generateBill` → auto-print receipt.
- **Regenerate:** confirm → `billing:cancelBill` (void) → items back to cart → rebill.
- **Table change:** ← Tables → pick table → `restoreTableState` hydrates cart/bills; multi-order → `TableBillsModal`.
- **Takeaway/Delivery:** Ctrl+T/D or quick routes → `quickBill` context, customer modal emphasis.
- **Scanner:** keystrokes buffered (100ms timeout), Enter ≥3 chars → `menu.findByBarcode` → add or toast.
- **Shortcuts:** F1/?, F2, /, arrows, Enter, +/−, Del, F4, F8, F9, F10, Ctrl+T/D, Esc — all via one `kbRef` listener.

## 6. Current product grid analysis

- `repeat(auto-fill, minmax(105px,1fr))`, gap 6px, card `p-1.5`, name 11.5px 2-line clamp, price 12.5px, + button 26px bottom-right.
- Card height ≈ **64–78px** (2-line names stretch it — no fixed height).
- At 1280×800 (sidebar ~224px → 1056 content; rail 170 + cart 440 → grid ~446px): **4 columns**, ~7–8 rows visible → ~28–32 products.
- Rail collapsed (44px): grid ~572px → **5 columns**.
- Liquor categories bypass the grid entirely (family pills + brand rows) — density there is already list-like.
- Search results are a compact single-column list — good.

**Remaining waste:** cards still carry hover lift/shadow, `NO PRICE`/`NO STOCK` absolute badges overlap name area, and 2-line clamp makes row heights uneven (ragged grid bottoms).

## 7. Current category navigation analysis

- Vertical rail, 170px, sections `🥃 Bar` / `🍽️ Kitchen` sorted by count, per-cat counts, collapse→44px icon strip persisted.
- Fits Option-D's rail concept already. Width is the only question: 170px is generous for ≤15 categories; 140–150px would still fit names+counts and hand ~25px back to the grid.
- Collapsed strip works but loses section labels (acceptable — dividers remain).

## 8. Current cart analysis

- 440px fixed. Header 44px. Items list: flex-1 with 45% floor, internal scroll, auto-scroll to newest line, 750ms amber flash on touched line.
- Row ≈ **44px** (name+rate cell, stepper, line total) — compact already; ~7–8 rows visible at 800px viewport.
- Summary block ≤55%: totals strip (natural height ~92–160px depending on quick-bill customer row + food/liquor split + discount) + action zone 200px fixed scroll.
- **Known cosmetic gaps:** unbilled state leaves ~90px dead space in the zone; partial mode overflows ~45px (scrolls, Record stays reachable).

## 9. Current payment section analysis

- Billed zone order: status strip → 5 method tiles → partial panel XOR customer input → Complete/Record → eBill|Regenerate.
- Pay modal duplicates method selection (4 chips) — intentional: modal is the authoritative record step; tiles preselect.
- Grand Total sits in the totals strip (16px amber) AND repeats in the status strip — deliberate redundancy, keeps the number visible when the zone scrolls.
- No exact/+10/+50/+100 tender shortcuts exist — amount entry is free typing (modal) or partial row. **Do not add** (out of scope).

## 10. Current scrolling/overflow analysis

- Three independent scroll regions: rail, grid, items list — plus the action zone's internal scroll.
- Items list can never be crushed below 45%; action zone never grows past 200px; billed↔unbilled swap causes **zero** outer layout shift.
- Autocomplete overlays downward inside the zone (extends scroll area, reachable).
- Page itself never scrolls (`overflow-hidden` at root).

## 11. Root cause of the (original) item-visibility problem

Fixed by v4, documented for the record: billed state used to append a ~340px stack (banner card + 64px tiles + customer card + buttons) under a natural-height totals strip, pushing the items list to ~2 visible rows. Root cause was **unbounded bottom growth**, not the list itself. Current fix: fixed 200px zone + 45% list floor + 55% summary cap.

## 12. Current screen-space allocation (1280×800, sidebar 224px)

| Region | Width | Height share |
|---|---|---|
| Header | full | 56px |
| Rail | 170px (44 collapsed) | ~744px |
| Grid | ~446px (572 collapsed) | ~744px minus search 54px (+pills ~90px on liquor) |
| Cart | 440px | 744px → header 44 + items ≥45% + summary ≤55% + status 33 |

Cart is **42%** of content width — strong prominence, matches Option-D intent.

## 13. Performance observations

- Every keystroke in search re-renders `PosScreen` → `MenuBrowser` + `CartPanel` (not memoized). `displayedItems` is `useMemo`'d; grid maps ~200 cards per render — fine on desktop, but `React.memo` on `MenuBrowser`/`CartPanel` would isolate cart typing from grid renders. **Optional polish, not required.**
- `localCart.find` per card per render — O(items×cart), trivial.
- 15s `setInterval` sync — cheap.
- No virtualization — acceptable for realistic menu sizes (<500).
- Animations: grid fade 150ms, + pulse 200ms, line flash 700ms — all transform/opacity, no layout thrash.
- Scanner listener + kb listener registered once via refs — no re-subscription churn.

## 14. Current keyboard/mouse/touch behavior

Full shortcut map in §5/§2. Arrow nav reads live column count (`getMenuColumnCount`) — auto-adapts to any grid density change. Typing in any field suppresses all shortcuts except F2. Pay modal open → Enter confirms. Esc closes overlays (pay modal excluded — has its own buttons). Touch = click equivalents; hit targets ≥26px.

## 15. Business logic contracts (DO NOT TOUCH)

`cartKey`/`line_key` schemes, `sentMap` KOT deltas, `allow_additional`, `idempotency_key`, `tax:compute`, server-side totals, `billing:*` IPC, `orders:*`, `payments` ledger, khata pending flow, stock consumption, `posCartRegistry` keys, `localStorage` contracts, auth/RBAC/licensing, all modal logic, scanner timing (100ms/≥3 chars/Enter), shortcut semantics.

## 16. Option-D layout analysis

Option-D's core ideas vs current state:

| Option-D idea | Current status |
|---|---|
| Category rail left | ✅ already (170px + collapse) |
| Compact product grid center | ✅ mostly — cards can go tighter |
| Fixed billing workspace right | ✅ 440px fixed, bounded scroll |
| Search above grid | ✅ already |
| Totals+payment pinned under items | ✅ fixed zone |
| Stronger cart prominence | ⚠️ cart is wide but visually flat — header/strip could carry more identity |
| Cleaner typography hierarchy | ⚠️ mixed inline styles + Tailwind, sizes vary 9–16px |

**Verdict:** the v4 layout already IS Option-D's skeleton. What remains is **density + hierarchy polish**, not restructuring.

## 17. Proposed target screen structure

```
┌─ HEADER 48px (was 56) ────────────────────────────────────┐
│ ← Tables │ G3 · Garden · 4 seats │ age │ F1 │ staff       │
├────────┬──────────────────────────────────┬───────────────┤
│ RAIL   │ SEARCH 44px (was 54)             │ CART 440px    │
│ 150px  ├──────────────────────────────────┤ ┌───────────┐ │
│ [⇤]    │ GRID — cards 56px fixed height   │ │ BILL HEAD │ │
│ All    │ minmax(100px) gap 6              │ │ 40px      │ │
│ 🥃Bar  │ ~5 cols / ~10 rows visible       │ ├───────────┤ │
│ 🍽️Kit  │                                  │ │ ITEMS     │ │
│        │                                  │ │ flex-1    │ │
│        │                                  │ │ scroll    │ │
│        │                                  │ ├───────────┤ │
│        │                                  │ │ TOTALS    │ │
│        │                                  │ │ fixed     │ │
│        │                                  │ ├───────────┤ │
│        │                                  │ │ ACTIONS   │ │
│        │                                  │ │ 200px     │ │
│        │                                  │ ├───────────┤ │
│        │                                  │ │ status 24 │ │
└────────┴──────────────────────────────────┴─┴───────────┴─┘
```

## 18. Proposed target information hierarchy

1. **Cart header** — table/bill identity (keep 40px, add subtle amber underline for "this is the bill").
2. **Items list** — the workspace.
3. **GRAND TOTAL** — bump to 18px, keep amber chip.
4. **Complete Payment / Generate Bill** — primary action always visible.
5. **Search** — slimmer, same position.
6. **Rail** — 150px default.
7. **Grid** — denser, fixed-height cards.
8. Secondary (eBill/Regenerate/Help/staff) — ghost/small, unchanged positions.

## 19. Proposed product-card dimensions

- **Height: 56px fixed** (kills ragged rows), padding 6px, gap 6px.
- `minmax(100px, 1fr)` → ~5 cols expanded rail, ~6 collapsed.
- Name 11.5px **single-line truncate** + peg/category on one 9.5px subline; price 12.5px bottom-left; + button 26px bottom-right (unchanged).
- Badges: `NO PRICE`/`NO STOCK` move to a 8px top-strip (no overlap with name).
- Keep: in-order red badge, liquor left-border, hover ring (drop `-translate-y` lift — subtle scale causes grid shimmer).

## 20. Proposed category navigation placement

- **Keep vertical rail** — it matches Option-D and the client's dropdown+rail habit.
- Default width **150px** (from 170) — names+counts still fit; grid gains ~20px.
- Collapse toggle stays (44px icon strip, persisted).
- Section headers stay; collapsed mode keeps tinted dividers.

## 21. Proposed cart width

- **440px fixed — keep.** It is the single biggest UX win already shipped; Option-D's "strong cart" is satisfied. Do not widen further — grid needs ≥4 columns at 1280px.

## 22. Proposed bill-row structure

Current single-row layout is already right. Refinements only:

- Row height **40px** (from ~44): stepper buttons 26px (from 28), padding `py-1`.
- Add **line index** `#` (4px gray, left of name) — aids verbal "line 3" communication. Zero logic cost.
- Keep: inline name/rate/qty edit, unsent dot, color rail, confirm-`?` delete.

## 23. Proposed scroll boundaries

Unchanged from v4 — already correct: rail / grid / items list / action zone scroll independently; page never scrolls; items floor 45%; summary cap 55%; zone 200px.

## 24. Proposed fixed/sticky sections

- Fixed: header, cart header, totals strip, action zone, status bar — already fixed.
- **New:** make the items-list header (`Items · N lines · qty`) `sticky top-0` inside the scroll region — keeps count visible while scrolling long bills. One-line change.

## 25. Proposed new-item visibility behavior

Already implemented and sufficient: auto-scroll to newest line + 750ms amber flash + toast + search refocus. **No change recommended.** (Optionally drop the toast for qty-bumps on existing lines — flash alone is enough; minor noise reduction.)

## 26. Proposed typography hierarchy

- Bill identity: 14px extrabold (keep).
- Item name: 13px semibold (keep).
- Numbers: tabular-nums everywhere (already mostly; enforce on qty + line total).
- Grand Total: **18px** (from 16).
- Section labels: 9–10px uppercase tracking (keep).
- Kill remaining inline `style={{fontSize}}` in CartPanel → Tailwind classes (consistency, no visual change).

## 27. Proposed spacing/density

- Header 56→48px. Search bar 54→44px (input 38→34px, padding p-2→p-1.5).
- Liquor pills block ~90→72px (pill py-2→py-1.5, header line merged).
- Cart status bar 33→24px (py-2→py-1, text 10px).
- Net gain: ~30px to the grid, ~9px to items list.

## 28. Proposed interaction improvements (no workflow change)

- **Sticky items header** (§24).
- **Line index** on rows (§22).
- **Drop card hover-lift** (§19) — reduces shimmer during fast scanning.
- **Toast dedup** on qty bump (§25).
- **`React.memo` on MenuBrowser/CartPanel** — isolates search-typing renders from the cart (§13). Optional.
- Nothing else — every other interaction already maps 1:1 to Option-D speed goals.

## 29. Exact components/files likely to change

| File | Change |
|---|---|
| `PosScreen.jsx` | header 48px; nothing else |
| `MenuBrowser.jsx` | rail 150px; search bar 44px; pills 72px; grid `minmax(100px)`; card fixed 56px, 1-line name, badge strip, drop hover-lift |
| `CartPanel.jsx` | row 40px + line index; sticky items header; grand total 18px; status bar 24px; inline-style cleanup |
| `index.css` | none (keyframes exist) |

## 30. Components/files that should NOT change

`posUtils.js`, `posCartRegistry.js`, `cartStore.js`, all modals, `SplitUpiQr`, `Button.jsx`, `Modal.jsx`, `EmptyState.jsx`, `Toast`, all of `electron/`, `services/`, `billing.js`, `tables.js`, `menu.js`, `translations.js`, `App.jsx`, `TablesScreen.jsx`, `TablesPOS.jsx` (dead).

## 31. Implementation sequence

Small, ordered, independently verifiable — see §RECOMMENDED IMPLEMENTATION PLAN.

## 32. Manual QA plan

1. Open `/pos/table/:id` — verify rail 150px, grid ~5 cols, cart 440px, header 48px.
2. Add 10 items — flash + scroll-into-view on each; items header sticky while scrolling.
3. Generate bill — zero layout shift; status strip shows; method tiles flat.
4. Partial → Record visible without scroll; customer input hidden.
5. Khata → hint caption + ⚠ in strip; customer autocomplete opens downward, fully reachable.
6. Collapse rail → 44px icons, persists across reload.
7. Liquor category → family pills slimmer; brand rows → variation modal → add.
8. Scanner: scan barcode → item added + flash. Shortcuts: F2/arrows/Enter/+/−/Del/F4/F8/F9/F10/Ctrl+T/D/Esc all work.
9. Right-click card → price override popup; Apply vs Set Menu Price.
10. Multi-bill table → picker; 2nd bill chip.
11. Complete payment → success modal → share actions → back to tables.
12. 1024×768 minimum check — grid ≥3 cols, cart intact, no horizontal scroll.

## 33. Acceptance criteria

- ≥8 item rows visible at 800px viewport, billed or unbilled.
- ≥5 grid columns at 1280px (rail expanded), ≥6 collapsed.
- Zero layout shift on unbilled→billed.
- Every §2 element present and functional; every §5 workflow identical.
- No new IPC, no schema, no logic diffs outside the 3 files in §29.

## 34. Risks / edge cases

- **Fixed 56px cards + long names** — single-line truncate mitigates; `title` tooltip preserves full name.
- **150px rail + long category names** — truncate + title attr; counts right-aligned.
- **Sticky items header** — must sit inside the scroll div, not the panel (z-index over rows).
- **48px header** — order-age chip + staff + F1 must still fit; drop chip padding if tight.
- **Partial mode** — still ~245px in 200px zone; Record stays above fold, rest scrolls (accepted).
- **`React.memo`** — only if added, must not break `flashLine`/`pulsedItem` prop-driven effects.
- **Line index** — purely presentational; must not enter `line_key`/sentMap logic.

---

# RECOMMENDED IMPLEMENTATION PLAN

One screen, five small phases. Each is independently shippable.

**PHASE 1 — Chrome density** (`PosScreen.jsx`, `MenuBrowser.jsx`)
Header 56→48px; search bar 54→44px; liquor pills ~72px; status bar 33→24px. Pure padding/height edits.

**PHASE 2 — Product card density** (`MenuBrowser.jsx`)
Grid `minmax(100px)`; card fixed 56px; 1-line name + subline; badge top-strip; drop hover-lift; rail 170→150px.

**PHASE 3 — Cart row + header polish** (`CartPanel.jsx`)
Row 40px; stepper 26px; line index; sticky items header; grand total 18px; inline-style → Tailwind cleanup.

**PHASE 4 — Optional render isolation** (`MenuBrowser.jsx`, `CartPanel.jsx`)
`React.memo` both components. Skip if any flash/pulse regression appears.

**PHASE 5 — Runtime QA**
Run §32 checklist end-to-end; verify §33 acceptance criteria.

**Explicitly out of scope:** everything in §15/§30. No new features, no new keys, no new IPC, no workflow changes.
