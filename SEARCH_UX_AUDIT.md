# Search UX Audit — every search box in the app

Read-only audit, 18-Nov-2026. Every search input, its match predicate, and
what an operator actually experiences.

**STATUS: all defects shipped 18-Nov-2026** — `src/utils/search.js` shared
`matches()` helper; PosScreen→substring+trim (stray `}` at EOF also removed);
TablesPOS→trim+cap+tier-price in search path; DailyReport→4 spots trimmed +
size-ml token + `w-56` + `dreg.searchProduct`; MenuItems×2→trim. Mobile PWA
table search verified clean (trim+includes). Re-verified post-fix: every
screen below now trims and substring-matches.

---

## Verdict

Search exists on **every screen where a long list lives** — coverage is
genuinely good. The problem is **consistency**: each screen hand-rolls its
own predicate, so the same typed word behaves differently in different
places. Three real defects found, ranked below.

---

## 🔴 Defect 1 — POS (PosScreen) misses mid-word matches; TablesPOS doesn't

`PosScreen.jsx:1509-1539` uses **`startsWith`** on name, category,
liquor_family, short_code:

```js
i.name.toLowerCase().startsWith(searchTerm) ||
i.category_name?.toLowerCase().startsWith(searchTerm) ||
i.liquor_family?.toLowerCase().startsWith(searchTerm) ||
i.short_code?.toLowerCase().startsWith(searchTerm) ||
String(i.barcode || '').startsWith(searchTerm)
```

- Typing `stag` finds **nothing** on PosScreen — must type `roy`/`royal`.
  Bartenders type the remembered word mid-name constantly (`pipers` for
  "100 Pipers", `imperial`, `signature`…).
- `TablesPOS.jsx:1258-1270` uses **`includes`** for the same field set —
  the two POS screens behave differently for the same query.
- PosScreen has the better result ranking (`rank()` code-first + 60-item
  cap at :1530-1539); TablesPOS returns matches uncapped with no ranking.

**Impact:** daily, on the highest-traffic screen. Search "works but finds
fewer items than expected" — the worst kind of bug (silent).

## 🟡 Defect 2 — `.trim()` is inconsistent; stray whitespace returns empty

`search.toLowerCase()` **without trim** on:

- `PosScreen.jsx:1512` — leading space kills every `startsWith` match.
- `TablesPOS.jsx:1260` — `includes` still works except the space must match.
- `MenuItems.jsx:334, 1176` (main list + unpriced table).
- `DailyReport.jsx:1809` (register toolbar), `:2987` (bill-picker),
  `:1622` (AddItemModal).

Everywhere else (`Suppliers`, `Khata`, `Expenses`, `TpStock`, `NtpStock`,
`KitchenStock`, `TablesScreen`, `ZeroStockModal`, all report panels) does
`search.trim().toLowerCase()`. Barcode paste carries whitespace from some
scanners — this bites the POS box hardest.

## 🟡 Defect 3 — bottle-size isn't searchable on the register

`DailyReport.jsx:1809` haystack = `name + category` only. `BarStock:1419`
and `ZeroStockModal:29` already include `${bottle_size_ml}ml` so `750`
or `750ml` lands there — the register (where the bottle-count workflow
lives) can't. Same for `pickSearch` (:2987, name only).

---

## Per-screen inventory (what's searched today)

| Screen | Predicate | Fields matched | Notes |
|---|---|---|---|
| **PosScreen** `displayedItems` | startsWith | name, cat, family, short_code, barcode | Rank + 60 cap. Defects 1+2 |
| **TablesPOS** `displayedItems` | includes | name, cat, family, short_code, barcode (startsWith) | No cap/rank. Defect 2 |
| **DailyReport** toolbar | includes (no trim) | name + category | w-44 input, hardcoded EN placeholder; `dreg.searchProduct` key exists |
| **DailyReport** ShiftSale modal | includes (trimmed) | name + category | src + target pickers — correct |
| **DailyReport** AddItem / bill-pick | includes (no trim) | name (+category) | — |
| **BarStock** | includes (trimmed) | name, display_name, cat, brand, scm, **size ml** | Gold standard |
| **KitchenStock** | includes (trimmed) | name, display_name, cat | ✓ |
| **TpStock / NtpStock** | includes (trimmed) | name, display_name, cat | ✓ |
| **Purchases / PurchaseHistory** | includes (trimmed) | invoice_no, tp_number, supplier | + TP-match dialogs (name, scm, size) ✓ |
| **Suppliers** | includes (trimmed) | supplier name **or any brand** | Smart brand-hit; link picker ✓ |
| **Expenses** | includes (trimmed) | number, payee, supplier, cat, bill_ref, notes | ✓ |
| **Khata** | includes (trimmed) | customer, phone, group | ✓ |
| **ServiceBoard** | includes (trimmed) | bill no, table, khata name, items, all barcode fields | Best search in app |
| **MenuItems** | includes (no trim) | name, short_code | + unpriced table (name only) |
| **Recipes** | includes (trimmed) | name, cat, **ingredients** | ✓ |
| **ExciseRegister** | includes (trimmed) | brand_name | Hidden on FLR-4 by design ✓ |
| **Users / Tables** | includes (trimmed) | name+email+role / table no | ✓ |
| **Reports panels** (12+) | includes (trimmed) | per-panel sensible fields | Consistent — the pattern to copy |
| **ZeroStockModal / StockPullModal** | includes (trimmed) | name, display_name, cat, size ml | ✓ |

## Screens with NO search (intentional candidates, not defects)

- `BarOrders` / `KitchenOrders` boards — tickets, few rows; low value.
- `TaskAssignment` — waiter task list; candidate.
- `Settings`, `Dashboard`, `Backup`, `Import`, `Diagnostics`,
  `Documentation`, `Activation`, `Login`, `PinScreen` — no long lists.

---

## Recommendations (priority order)

1. **Shared matcher** — one `matches(q, ...fields)` helper (trim +
   lowercase + includes) imported everywhere; kills the whole drift class.
2. **PosScreen → includes** for name/cat/family (keep short_code/barcode
   startsWith — prefix codes are the fast path). Keeps its rank + cap.
3. **DailyReport register search** — add `bottle_size_ml`+"ml" to the
   haystack, widen input (`w-44` → `w-56`), use `t('dreg.searchProduct')`.
4. **Trim everywhere** — PosScreen, TablesPOS, MenuItems ×2,
   DailyReport ×3.
5. Optional: clear-✕ button on dense searches (only MenuBrowser has one);
   search on BarOrders/KitchenOrders boards if ticket volume grows.
