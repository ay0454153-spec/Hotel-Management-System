# HOTELBARDOST — CLIENT MOCKUP VISUAL LANGUAGE UI/UX ENHANCEMENT AUDIT

**Scope:** Read-only forensic audit of the HotelBarDost desktop POS UI against the client-provided reference mockup `shopmate_pos.html`.
**Goal:** Identify selective visual-language upgrades that polish and professionalize the app — **no redesign, no workflow changes, no functional changes**.
**Status:** Audit complete. No code was modified.

---

## 1. EXECUTIVE SUMMARY

HotelBarDost is already **structurally close** to the mockup's design language: light content surfaces, a single warm accent (amber vs the mockup's orange), compact density, card-based containers, and a shared component layer (`Button`, `Modal`, `Input`, `Badge`, `Card`, `EmptyState`) that the mockup also uses conceptually.

The gap is **not** layout or features — it is **consistency of execution**:

- **Two styling systems coexist.** Newer modules (Khata, Purchases, MenuBrowser, CartPanel) use disciplined Tailwind classes; older surfaces (TablesScreen, KitchenOrders, BarOrders, ServiceBoard, PosScreen header, BarStock actions) use large blocks of inline `style={{}}` with hard-coded hex values.
- **Emoji is used as iconography** in ~9 places (🪑 🍛 🥃 💵 📱 💳 🪙 👤 ⚠️ ✏️ 🔀 🖨 🛵 🥡) where the mockup — and the rest of the app — uses Lucide icons.
- **The payment-method badge is copy-pasted identically into 3 files** (`KitchenOrders.jsx`, `BarOrders.jsx`, `ServiceBoard.jsx`).
- **Accent color drifts:** amber is the brand accent, but BarStock uses `purple-500`, KitchenStock uses `green-500`, ServiceBoard uses `indigo-500`, Khata groups use `violet`, and CartPanel liquor rails use `indigo`. The mockup uses **one** accent plus a small fixed semantic palette.
- **Tables are inconsistent:** some are wrapped in bordered rounded containers with sticky headers (Khata, PurchaseItemsGrid, MenuItems), others are bare full-bleed tables (BarStock, KitchenStock, Purchases list).
- **Three modals bypass the shared `Modal` component** (TablesScreen add/edit table, HeldOrdersModal, ShiftHistoryModal) with hand-rolled overlays.

**Bottom line:** Maximum visual improvement for minimum disruption = **converge the older screens onto the primitives the app already has**, plus a small set of mockup-inspired polish (dense sticky-header tables, tabular numerals, pill tags, one accent). No screen needs a redesign.

---

## 2. MOCKUP VISUAL PRINCIPLES (shopmate_pos.html)

Extracted from the mockup's CSS (`:root` variables + component rules):

### 2.1 Color system
- **Chrome:** dark navy sidebar `#182634` (with `#20323f`, `#26394a` variants); white topbar; light gray-50 `#f7f8fa` content background.
- **Accent:** single orange `#ff6a3d` (dark `#e2551f`, light tint `#fff1ec`).
- **Semantics (fixed, restrained):** green `#1a9c5c`, red `#e0483e`, blue `#2f80ed`, gold `#c9971f`, purple `#7c5cd6`, teal `#0f9d9d` — each with a matching light tint used for tag/badge backgrounds.
- **Neutrals:** a 7-step gray scale; borders are always `--gray-200` `#e2e6eb`.

### 2.2 Buttons
- One `.btn` base: `padding 8px 14px`, `font-size 13px`, `font-weight 700`, `border-radius 8px`, `1px` border.
- Hierarchy by color only: `.btn-primary` (accent), `.btn-green`, `.btn-red`, default (white), `.btn-ghost` (borderless), `.btn-sm` (`5px 10px`, `12px`).
- **No gradients, no mixed paddings, no emoji inside buttons.**

### 2.3 Tables
- Dense: `td/th padding 9px 10px`, `font-size 12.5–13px`.
- Headers: `11px`, uppercase, `letter-spacing .3px`, `font-weight 700`, gray-500 on gray-50, **sticky** inside `.tbl-wrap` (bordered, rounded, `max-height` scroll container).
- Numeric columns: `text-align:right` + `font-variant-numeric:tabular-nums`.
- Codes/IDs: `.mono` (ui-monospace, 11.5px).
- Row hover: `background:gray-50`. Inactive rows: `.row-off` (opacity .5).

### 2.4 Tags / badges
- `.tag`: pill (`border-radius 20px`), `padding 2px 8px`, `11px`, `font-weight 700`, always **light tint background + saturated text** (e.g. `tag.liquor` = gold-light bg + gold text). ~15 semantic variants, all same shape.

### 2.5 Forms
- Label: `12px`, `font-weight 700`, gray-700, `margin-bottom 5px`.
- Input: `padding 9px 10px`, `radius 8px`, `1px` gray-200 border, focus = accent border (no ring).
- `.form-grid` 2-col; `.sec-title` = 11px uppercase section dividers inside long forms.

### 2.6 Cards & KPIs
- `.card`: white, `1px` gray-200 border, `radius 10px`, `padding 16px`, subtle shadow.
- `.kpi`: `11.5px` uppercase gray label, `22px` `font-weight 800` navy value, optional `11px` sub-line; accent/green/red value variants.
- `.chip` (stat chip): `10px` uppercase label + `15px` extrabold value — used as inline stat strips.

### 2.7 Modals
- Overlay `rgba(15,22,30,.5)`; box `radius 14px`, default width `480px` (`.wide` 720px, `.lg` 840px, `.xl` 980px).
- **Sticky header** (`15px` extrabold navy title + × close), padded body, footer with **right-aligned** action buttons.

### 2.8 Navigation & chrome
- Sidebar: dark navy, `210px`, grouped nav with `10px` uppercase section labels, active item = **solid accent fill**.
- Topbar: `56px` white, `16.5px` extrabold navy title, clock on the right.
- Toast: navy background pill, top-right.
- Tabs: `.tabbar` underline style (accent underline + light tint) and `.pill-tab` (rounded-full, **navy** active).
- Segmented control `.seg`: joined buttons, navy active.
- Callouts `.note`: info/warn/err/ok tinted boxes with colored borders.

### 2.9 What the mockup does NOT do
- No emoji anywhere — all iconography is text/CSS.
- No gradients on surfaces (only the login backdrop).
- No per-screen accent colors — one accent everywhere.
- No inline styles — everything is a named class.

---

## 3. CURRENT-STATE INVENTORY (what HotelBarDost already does well)

These already match or exceed the mockup's standard — **do not touch**:

- **Shared primitives** — `src/components/shared/Button.jsx` (5 variants × 4 sizes, loading/disabled), `Input.jsx`/`Select`/`Textarea` (label + error + focus), `Badge.jsx` + `StatusBadge` (semantic variants), `Card.jsx`/`KPICard`, `Modal.jsx` (sizes, sticky header, footer, Escape/Tab-trap/autofocus/`onEnter`), `EmptyState.jsx`, `ConfirmDialog`.
- **Purchases entry workflow** — `Purchases.jsx` + `purchases/` components: numbered `SectionHead` workflow, tinted composer panel (`PurchaseStockEntry`), dense committed-lines grid (`PurchaseItemsGrid`), summary strip (`PurchaseSummary`), collapsible transporter section. This is the **best-realized mockup-style surface in the app**.
- **Khata module** — `Khata.jsx` + `khata/` components: KPI strip, pill filters, dense table with hover row-menu, detail modal with inline collect row, group manager. Clean, consistent, class-based.
- **POS menu + cart** — `MenuBrowser.jsx` (category rail, liquor family pills, search-list mode, tile grid) and `CartPanel.jsx` (recently redesigned item cards with color rails, payment-method tiles with brand colors, partial-pay inline input).
- **TableGrid** — status tiles with icon + text status (never color-only), list view, quick-bill tiles, area group headers.
- **EBillModal / TableBillsModal / PaymentSuccessModal / CustomerModal / LiquorVariationModal** — all use shared `Modal`, clean structure.
- **Reports hub** — grouped card grid (`Reports.jsx`), consistent `ReportCard`.
- **TopBar** — `56px` white bar, extrabold title + subtitle, action slot, shift pill, language toggle, utility popovers. Matches the mockup topbar pattern almost exactly.

---

## 4. GAP ANALYSIS BY ELEMENT

### 4.1 Color & chrome

| Area | Current | Mockup | Gap |
|---|---|---|---|
| Sidebar | White `bg-white`, amber active pill | Dark navy, accent active fill | **Optional** — dark sidebar is the mockup's signature but is a brand-level change (see §7 Tier 3) |
| Accent | `amber-500` `#f59e0b` | `#ff6a3d` orange | Keep amber — equivalent role; do not re-brand |
| Secondary accents | purple (BarStock), green (KitchenStock), indigo (ServiceBoard/CartPanel liquor), violet (Khata groups), emerald/sky/rose (payment tiles) | One accent + fixed semantic set | **Real gap** — too many ad-hoc accents; keep semantic colors only where they carry meaning (liquor=indigo, kitchen=emerald is defensible; purple BarStock form chips are not) |
| Status colors | red/amber/emerald/gray — consistent | same | Aligned |

### 4.2 Buttons — consistency map

| Pattern | Where | Verdict |
|---|---|---|
| Shared `<Button>` | TopBar actions, Khata, Purchases, Settings, Users, Backup, all `Modal` footers, Dashboard | ✅ Canonical |
| Tailwind class buttons (not shared) | MenuBrowser quick-add, PurchaseStockEntry ADD ITEM, TableBillsModal Open, ServiceBoard advance, Khata collect row, filter pills everywhere | ⚠️ Visually fine but bypasses `Button` — acceptable; optionally migrate |
| **Inline `style={{}}` buttons** | `TablesScreen.jsx` (add-table, view toggle, context menu, both modals), `KitchenOrders.jsx` / `BarOrders.jsx` (filter chips, View/Reprint), `ServiceBoard.jsx` (quick-range chips, kind/pay filters, View/Reprint), `PosScreen.jsx` header (Back, F1, staff chip), `BarStock.jsx` (Issue/Return/History/Adjust/Edit/Delete — **6 different hand-built styles**) | ❌ **Primary inconsistency** — different padding, radii, borders, fonts per site |
| Hover-reveal icon buttons | KitchenStock, MenuItems, Khata, Purchases (`opacity-0 group-hover`) | ✅ Consistent pattern |
| Always-visible action buttons | BarStock row actions (6 buttons/row) | ⚠️ Densest row in app; inconsistent with the hover-reveal pattern used elsewhere |

### 4.3 Typography

| Element | Current | Mockup | Gap |
|---|---|---|---|
| Page title | `text-base font-extrabold` (16px) in TopBar | 16.5px extrabold navy | ✅ Aligned |
| Section titles | `text-sm font-bold` / `text-xs uppercase` | 14.5px card titles, 11px `.sec-title` | ✅ Close |
| Table headers | `text-xs font-bold uppercase tracking-wider` (12px) | 11px | Minor — could drop to `text-[11px]` for density |
| Body/table text | `text-sm` (14px) | 12.5–13px | Slightly larger; acceptable |
| **Money/numerals** | `font-mono` in KitchenOrders/BarOrders/ServiceBoard totals + Purchases invoice/TP; `tabular-nums` only in CartPanel; plain elsewhere | `tabular-nums` on all numeric cols, `.mono` for codes | **Gap** — standardize: `tabular-nums` for amounts, `font-mono` for bill/TP/invoice numbers |
| Tiny labels | `text-[10px]`/`text-[11px]` uppercase used well in Khata/Purchases | same | ✅ |

### 4.4 Tables

| Screen | Container | Sticky header | Numeric align | Verdict |
|---|---|---|---|---|
| KhataCustomerTable | Bordered rounded wrap ✅ | No | Outstanding right ✅ | Good |
| PurchaseItemsGrid | Bordered rounded wrap ✅ | No | qty/rate/total right ✅ | Good |
| MenuItems | Bare table | ✅ sticky | Price left | Good |
| BarStock / KitchenStock | Bare full-bleed table | No | Stock cells are boxed chips (BarStock) / plain (KitchenStock) | ⚠️ Wrap + sticky |
| Purchases list | Bare full-bleed table | No | Total left-aligned | ⚠️ Wrap + sticky + right-align total |
| ExciseRegister | Bordered rounded wrap ✅ | No | Numerics right + `font-mono` ✅ | Good |
| KhataCustomerDetail bills | Bordered wrap + sticky ✅ | ✅ | right ✅ | Best-in-app |

### 4.5 Tags / badges

- `Badge`/`StatusBadge` shared component exists and is used in MenuItems, Purchases, Users, TableBillsModal, EBillModal. ✅
- **Duplicated inline badges:** `getPaymentBadge` is **copy-pasted identically** into `KitchenOrders.jsx` (lines 10–61), `BarOrders.jsx` (lines 10–61), `ServiceBoard.jsx` (lines 36–55) — emoji + inline styles. → extract to one shared component.
- Ad-hoc inline tags: `UNPAID`/`COLLECTED`/`Legacy`/`BILL`/`NO PRICE`/`NO STOCK` spans — consistent enough in shape, but should route through `Badge` variants where trivial.

### 4.6 Forms

- Shared `Input`/`Select`/`Textarea` used in Settings, Users, BarStock/KitchenStock modals, Purchases, MenuItems. ✅
- **Raw inputs with inline styles:** TablesScreen add/edit-table modals, PosScreen header area, KitchenOrders/BarOrders/ServiceBoard date inputs + filter chips, BarStock issue/return modals. → migrate to `Input` or at least the standard class string (`px-3 py-2 text-sm border border-gray-200 rounded-lg focus:border-amber-500 outline-none`).

### 4.7 Modals

| Modal | Implementation | Verdict |
|---|---|---|
| Shared `Modal` | ~15 modals (Khata×4, Purchases×5, BarStock×4, KitchenStock×2, MenuItems×3, Users×3, Settings, ServiceBoard bill view, CustomerModal, EBillModal, TableBillsModal, PaymentSuccessModal, LiquorVariationModal) | ✅ Canonical |
| **Hand-rolled overlays** | `TablesScreen.jsx` Add/Edit Table (inline styles, no Escape/focus-trap), `HeldOrdersModal.jsx`, `ShiftHistoryModal.jsx` (custom overlay divs) | ❌ Convert to `Modal` — gains Escape, autofocus, consistent chrome for free |
| `ConfirmDialog` | Used consistently for deletes/deactivate | ✅ |

### 4.8 Iconography

- **Lucide icons** used correctly in ~90% of the app. ✅
- **Emoji as UI icons:** `KitchenOrders.jsx`/`BarOrders.jsx`/`ServiceBoard.jsx` (🪑 🍛 🥃 💵 📱 💳 🪙 👤 🛵 🥡 🖨), `TablesScreen.jsx` context menu (✏️ 🔀 🗑) + summary bar (🟢🔴🟡 ⚠️), `MenuItems.jsx`/`MenuBrowser.jsx` category icons (🍽️ — **data-driven from `categories.icon`, keep**), `BarStock.jsx` (⚠️ in stock chips).
- Verdict: replace **UI-chrome emoji** with Lucide; **keep data-driven category emoji** (user-configurable content, not chrome).

### 4.9 Toolbars / filter rows

- Four near-identical filter-chip rows exist with inline styles: `KitchenOrders`, `BarOrders`, `ServiceBoard` (×2 rows), `TablesScreen` (area tabs — Tailwind, good). → one shared `FilterChips`/`SegmentedControl` pattern (mockup `.seg` / `.pill-tab`).
- Search inputs: consistent class string already (`pl-8 pr-3 py-1.5 text-xs border rounded-lg`) across BarStock, KitchenStock, Purchases, Users, Excise, Khata, MenuItems. ✅

### 4.10 Notifications / callouts

- `Toast` component exists (check its styling vs mockup navy toast — minor).
- Inline alert boxes: TablesScreen low-counter warning (red inline box), Dashboard "Needs Attention" section, Settings tax-profile warning (amber box), BarStock negative-stock chips. → optional shared `.note` callout variants (info/warn/err/ok) like the mockup.

---

## 5. SCREEN-BY-SCREEN SCORECARD

| Screen / Area | Files | Score | Classification |
|---|---|---|---|
| Dashboard | `Dashboard.jsx` | 8/10 | **MINOR POLISH** — solid KPI cards + alerts; align KPI value sizing to `text-2xl font-extrabold` and use `tabular-nums` |
| Tables | `TablesScreen.jsx`, `TableGrid.jsx` | 6/10 | **TARGETED ENHANCEMENT** — grid itself is good; inline-style modals, emoji context menu, inline-style summary bar |
| POS order view | `PosScreen.jsx`, `CartPanel.jsx`, `MenuBrowser.jsx` | 8.5/10 | **MINOR POLISH** — recently redesigned; only the header strip uses inline styles |
| Kitchen history | `KitchenOrders.jsx` | 5/10 | **TARGETED ENHANCEMENT** — inline styles throughout, emoji badges, duplicated `getPaymentBadge` |
| Bar history | `BarOrders.jsx` | 5/10 | **TARGETED ENHANCEMENT** — identical issues to KitchenOrders (files are near-duplicates) |
| Service Board / History | `ServiceBoard.jsx` | 5.5/10 | **TARGETED ENHANCEMENT** — same badge duplication + inline filter chips; ticket cards themselves are fine |
| Khata | `Khata.jsx`, `khata/*` | 9/10 | **KEEP** — reference implementation for the rest of the app |
| Purchases | `Purchases.jsx`, `purchases/*` | 9/10 | **KEEP** — list table needs wrap+sticky only; entry modal is exemplary |
| Bar Stock | `BarStock.jsx` | 6/10 | **TARGETED ENHANCEMENT** — purple accent drift, 6 always-visible inline-style action buttons, bare table |
| Kitchen Stock | `KitchenStock.jsx` | 7.5/10 | **MINOR POLISH** — green accent drift, bare table; row actions already correct |
| Menu Items | `MenuItems.jsx` | 8.5/10 | **MINOR POLISH** — consistent; category sidebar + sticky table already good |
| Reports hub | `Reports.jsx` | 9/10 | **KEEP** (panels owned by separate session — do not touch) |
| Excise Register | `ExciseRegister.jsx` | 8/10 | **MINOR POLISH** — wrapped tables + mono numerics already; tab buttons could use shared pill style |
| Settings | `Settings.jsx` | 8/10 | **MINOR POLISH** — consistent `Section` cards + shared inputs |
| Users | `Users.jsx` | 8.5/10 | **MINOR POLISH** — clean cards + permission matrix |
| Backup | `Backup.jsx` | 9/10 | **KEEP** — action cards + history list are clean |
| Sidebar / TopBar | `Sidebar.jsx`, `TopBar.jsx` | 8.5/10 | **KEEP** — optional dark-navy sidebar is a Tier-3 brand decision |
| Modals (shared) | `Modal.jsx`, `ConfirmDialog` | 9.5/10 | **KEEP** — matches mockup modal spec |
| Held/Shift modals | `HeldOrdersModal.jsx`, `ShiftHistoryModal.jsx` | 5/10 | **TARGETED ENHANCEMENT** — convert to shared `Modal` |
| Toasts | `Toast.jsx` | 8/10 | **KEEP** — optional navy restyle Tier 3 |

**No screen requires SIGNIFICANT UX OPPORTUNITY (redesign). Nothing requires DO NOT TOUCH for visual-debt reasons** — functional/logic code is always do-not-touch regardless.

---

## 6. TIERED RECOMMENDATIONS

### TIER 1 — Quick wins (class-only / extraction, lowest risk, highest visual payoff)

1. **Extract shared `PaymentBadge`** — new `src/components/shared/PaymentBadge.jsx` (or add to `Badge.jsx`): cash/UPI/card/khata variants with Lucide icons (`Banknote`, `Smartphone`, `CreditCard`, `BookOpen`), light-tint bg + colored text. Replace the 3 identical `getPaymentBadge` copies in `KitchenOrders.jsx`, `BarOrders.jsx`, `ServiceBoard.jsx`.
2. **Emoji → Lucide sweep (chrome only):** `KitchenOrders`/`BarOrders`/`ServiceBoard` (🪑→`Armchair`/`Hash`, 🍛→`UtensilsCrossed`, 🥃→`Wine`, 👤→`User`, 🛵→`Bike`, 🥡→`ShoppingBag`, 🖨→`Printer`), `TablesScreen` context menu (✏️→`Pencil`, 🔀→`ArrowLeftRight`, 🗑→`Trash2`) and summary dots (🟢🔴🟡→ colored `<span>` dots or `Circle`). **Keep** `categories.icon` emoji (user data).
3. **Table wrapper standardization:** wrap bare tables in `BarStock`, `KitchenStock`, `Purchases` list with `border border-gray-200 rounded-xl overflow-hidden` + `sticky top-0` on `<thead>` (pattern already in `MenuItems`/`KhataCustomerDetail`).
4. **Numeric standardization:** add `tabular-nums` to all money/qty columns; `font-mono` for bill/TP/invoice numbers (already done in Purchases list — extend to Khata detail, Excise, history cards).
5. **Convert 3 hand-rolled modals to shared `Modal`:** `TablesScreen` Add/Edit Table, `HeldOrdersModal`, `ShiftHistoryModal` — gains Escape, focus-trap, autofocus, consistent chrome.
6. **Standardize raw inputs:** replace inline-style inputs in `TablesScreen` modals, `KitchenOrders`/`BarOrders`/`ServiceBoard` date/search inputs, `BarStock` issue/return modals with the shared class string or `Input` component.

### TIER 2 — Targeted enhancement (small refactors, still visual-only)

7. **Shared `FilterChips` component** — one pill-chip row component (idle: white/gray-200; active: amber-500 white) replacing 4 inline-style copies in `KitchenOrders`, `BarOrders`, `ServiceBoard` (quick-range + kind + pay rows). Mirrors mockup `.pill-tab`/`.seg`.
8. **BarStock action column** — replace the 6 always-visible inline-style buttons with the hover-reveal icon-button pattern used in `KitchenStock`/`MenuItems` (Issue/Return stay as compact labeled buttons if desired, History/Adjust/Edit/Delete become icon buttons).
9. **Accent alignment:** BarStock `purple-500` chips → `amber-500` (or `indigo-500` to match the liquor rail); KitchenStock `green-500` → keep `emerald` (kitchen semantic) but use the same shade family as elsewhere; ServiceBoard advance `indigo-500` → keep (action color) or align to amber.
10. **PosScreen header** — convert inline styles to Tailwind classes (pure refactor, zero visual change) for maintainability.
11. **Shared `.note` callout classes** — optional `Note` component (info/warn/err/ok) for TablesScreen low-stock alert, Settings tax warning, Dashboard attention items.
12. **Table header density** — drop table `th` from `text-xs` to `text-[11px]` app-wide for mockup-level density (one-line change per table or a shared class).

### TIER 3 — Larger / optional (client decision, brand-level)

13. **Dark navy sidebar** — the mockup's signature chrome (`#182634` bg, accent active fill, light text). Biggest single visual change; changes brand feel. Recommend showing the client a toggle/screenshot before committing.
14. **Navy toast** — restyle `Toast` to dark navy bg (mockup) instead of current variant colors.
15. **KPI value sizing** — align all KPI numbers to `text-2xl font-extrabold tabular-nums` (Dashboard, KhataSummary, BarStock stats) for the mockup's `22px/800` look.
16. **History cards → optional dense table** — ServiceBoard/Kitchen/Bar history could offer a table view toggle (mockup is table-first); keep cards as default since they're already shipped.

---

## 7. FILE / COMPONENT MAPPING

| Change | Files touched | Type |
|---|---|---|
| Shared `PaymentBadge` | NEW `src/components/shared/PaymentBadge.jsx`; edit `KitchenOrders.jsx`, `BarOrders.jsx`, `ServiceBoard.jsx` | Extract + delete dupes |
| Emoji → Lucide | `KitchenOrders.jsx`, `BarOrders.jsx`, `ServiceBoard.jsx`, `TablesScreen.jsx`, `BarStock.jsx` | Class/JSX only |
| Table wrap + sticky | `BarStock.jsx`, `KitchenStock.jsx`, `Purchases.jsx` | Class only |
| `tabular-nums`/`font-mono` | `KitchenOrders.jsx`, `BarOrders.jsx`, `ServiceBoard.jsx`, `KhataCustomerDetail.jsx`, `Purchases.jsx`, `ExciseRegister.jsx` | Class only |
| Modal conversion | `TablesScreen.jsx` (×2), `HeldOrdersModal.jsx`, `ShiftHistoryModal.jsx` | JSX restructure onto `Modal` |
| Raw input standardization | `TablesScreen.jsx`, `KitchenOrders.jsx`, `BarOrders.jsx`, `ServiceBoard.jsx`, `BarStock.jsx` | Class only |
| `FilterChips` shared | NEW `src/components/shared/FilterChips.jsx`; edit `KitchenOrders.jsx`, `BarOrders.jsx`, `ServiceBoard.jsx` | Extract |
| BarStock actions | `BarStock.jsx` | JSX/class |
| Accent alignment | `BarStock.jsx`, `KitchenStock.jsx`, `ServiceBoard.jsx` | Class only |
| PosScreen header | `PosScreen.jsx` | Class only |
| Dark sidebar (opt) | `Sidebar.jsx` | Class only |
| Toast navy (opt) | `Toast.jsx` | Class only |

**Zero files outside `src/` are touched. Zero IPC/DB/logic changes.**

---

## 8. RISK ASSESSMENT

| Item | Risk | Notes |
|---|---|---|
| PaymentBadge extraction | **Low** | Identical code ×3; pure dedup |
| Emoji → Lucide | **Low** | Visual swap; keep `categories.icon` data emoji |
| Table wrap/sticky | **Low** | Additive classes; watch `overflow-x` on wide tables (BarStock has 9 cols — wrap already scrolls) |
| Modal conversion | **Low-Med** | Must preserve `onEnter` behavior + autofocus; TablesScreen modals have Enter-to-save already wired |
| FilterChips extraction | **Low** | Same visual output, shared source |
| BarStock action column | **Medium** | 6→fewer visible buttons changes muscle memory; Issue/Return are primary workflow — keep them labeled |
| Accent alignment | **Low** | Class swap; purple→amber in BarStock form chips only |
| Dark sidebar | **Medium (brand)** | Pure CSS but changes app identity — client sign-off needed |
| History card→table | **Medium** | Optional toggle only; do not replace cards outright |

---

## 9. IMPLEMENTATION ORDER (recommended)

1. **Shared `PaymentBadge`** + delete the 3 copies (biggest dedup win).
2. **Emoji → Lucide** sweep in KitchenOrders/BarOrders/ServiceBoard/TablesScreen.
3. **Table wrap + sticky headers** in BarStock/KitchenStock/Purchases; `tabular-nums` on money columns everywhere.
4. **Modal conversions** (TablesScreen ×2, HeldOrders, ShiftHistory) + raw input standardization.
5. **`FilterChips` shared component** + migrate the 4 chip rows.
6. **BarStock action column** + accent alignment (purple→amber/indigo, green→emerald).
7. **PosScreen header** inline→classes (hygiene).
8. *(Optional, client approval)* **Dark navy sidebar**, navy toast, KPI sizing pass.

Each step is independently shippable and reversible; steps 1–6 are the "maximum improvement / minimum disruption" core.

---

## 10. EXPLICIT NON-GOALS (confirmed)

- No layout/workflow/navigation changes.
- No new features, no removed features.
- No changes to `Reports.jsx` panels (owned by another session), `services/`, `electron/`, `database/`.
- No re-branding of the amber accent to mockup orange.
- No global font/size overhaul — only the specific density items listed.
- Category emoji icons (`categories.icon`) are user data — **kept**.
