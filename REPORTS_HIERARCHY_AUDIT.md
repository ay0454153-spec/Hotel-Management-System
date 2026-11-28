# REPORTS HIERARCHY AUDIT — HotelBarDost

> **Scope:** Every report/analytics surface — which hierarchy levels each one already renders, where the bar (liquor) hierarchy must differ from the food/general chain, and the proposed canonical tree per report.
> **Audit-only:** no code changed. Companion to `REPORTS_ECOSYSTEM_AUDIT.md`.
> **Context:** Category-wise Sales Details was just changed to fold same-brand size variants into one brand row (`30×1 · 90×2 · 180×3`). This audit extends that idea to the whole reporting surface.

---

## 1. The two natural hierarchies

### 1A. BAR (liquor) chain — five levels

```
POS rail group            Hard Liquor / Beer / Wine / Mild & Breezer / MML / Cigarettes / Cold Drinks
  └ excise_class          spirits · fermented · wine · mild · mml        (item_type='bar' cats only)
      └ liquor family     Whisky / Rum / Beer / Vodka / Wine / Brandy / Gin / Other   (normalizeLiquorFamily)
          └ brand         pegBrandKey / brandKey — '8PM', 'McDowell No1', 'Kingfisher'
              └ bottle size  30 · 60 · 90 · 180 · 375 · 500 · 750 ml
                  └ serving    peg pour / full bottle / SEAL-PK-PARCEL mode
```

Machinery already exists in `posUtils`: `brandKey`, `pegBrandKey`, `cleanName`, `mlFromName`, `brandRowsSort`, `mlLadderSort`, `groupByBrand`, `liquorFamilyOf`, `BAR_GROUP_DEFS`, `barGroupCatIds`.

### 1B. FOOD / GENERAL chain — three levels

```
POS rail group            Veg / Non-Veg / Starters / Rice-Biryani / Breads / Desserts / Breakfast … (FOOD_GROUP_DEFS)
  └ menu category         category_id / category_name
      └ item              menu_items row (no sizes, no pools)
```

Kitchen stock has its own short chain: `scope (Kitchen/Bar/All)` → item. Purchases chain: supplier → invoice → line. These are report-specific, not part of the shared item tree.

### 1C. Where the chains must differ

- **Size only exists on the bar side.** 30/90/180 ml series is meaningless for food — food rows must never show an empty Sizes column.
- **Family level only exists on the bar side** — `liquorFamilyOf` has no food analogue; forcing it onto food produces 'Other' everywhere.
- **Pool (TP/NTP) is bar-only** — TP vs Non-TP splits make sense only for excise stock.
- **Serving mode is bar-only** — peg vs bottle vs parcel; food sells in units.
- **Excise class is bar-only** — IMFL/MML badges carry statutory meaning; food has no regulator.

**Differentiation rule:** a report's row tree should pick its chain by `item_type === 'bar'` (or category excise_class), never apply one shape to both.

---

## 2. What each report already does today

| Report | Current row hierarchy | Levels present | Missing vs. canonical chain |
|---|---|---|---|
| **Category-wise Sales · Summary** | POS group → qty/amount | group | category level (folded into rail group — acceptable) |
| **Category-wise Sales · Details** | POS group → brand → `sizes[]` (ml×qty) | group → brand → size | family level; serving-mode split (peg vs bottle collapsed together) |
| **Item-wise Sales** | flat rows, `brandRowsSort` adjacency only | item (implicit brand adjacency) | NO fold — same brand's 30/90/180 still separate lines; no group headers |
| **Brand-wise Sales** | `brand|size` groups, register sort size→brand | brand → size | family level; serves only liquor (correctly scoped) |
| **Liquor Margin** | flat rows + brand/size columns, `brandRowsSort` adjacency | item w/ brand+size metadata | brand fold; family headers |
| **Stock Profit Projection** | brand rows (already folded) | brand | size breakdown inside brand |
| **TP vs Non-TP** | pool (TP/NTP) → items | pool → item | family/brand nesting inside pool |
| **VAT Report** | TP-sold items, rate-edit | item | brand fold |
| **Item Recipe Sale** | item → ml consumed | item → ml | brand→size nesting |
| **Daily Sales** | day → totals | day | fine — non-item axis |
| **Bill-wise Sales** | bill rows | flat | fine — transaction axis |
| **Tables / Areas** | table/area rows | flat | fine — location axis; area→table nesting possible (below) |
| **Payment / Discount / GST / Voided / Rate-overrides** | day or bill rows | flat | fine — money axis |
| **EOD / Daily Collection** | multi-table doc (payments, verify, expenses…) | section | sections already act as top level — keep |
| **Stock Snapshot / Movement / Inventory Value / Wastage** | scope → items | scope → item | bar items could carry family/brand nesting; kitchen items stay flat |
| **Purchases / Suppliers / Direct / Transfers** | supplier/invoice rows | flat | supplier→invoice nesting is the natural tree |
| **Khata reports** | customer rows | flat | fine — customer axis |
| **Waiter Performance / Task Completion** | waiter rows | flat | fine — staff axis |
| **Expenses family** | date/category rows | flat | fine — expense axis |
| **Excise registers (FLR-3A/4/chatai/litre)** | excise section → size-segment → brand grid | section → size → brand | already the deepest tree — untouched, do not re-fold |
| **Daily Bar Register** | pool (TP/NTP) → items | pool → item | statutory layout — leave alone |

---

## 3. Gaps — where hierarchy is missing or inconsistent

| # | Gap | Severity |
|---|---|---|
| H1 | **Item-wise Sales has no fold.** The same item appears as `All Season 90ml`, `Bacardi Black 180ml`, `Classic Gold 30ml`, `Classic Gold 90ml` — separate lines. Category-wise Details folds; the sibling panel doesn't. | High — visible inconsistency |
| H2 | **Liquor Margin keeps brand+size as columns, not rows.** Rows are per-item with `Brand`/`Size` text columns — a family→brand→size tree would collapse 60 liquor lines to ~15 brands. | Medium |
| H3 | **No family level anywhere.** `liquorFamilyOf` exists but no report groups Whisky/Rum/Beer inside Hard Liquor. Excise sections imply it but POS-group reports skip straight to brand. | Medium |
| H4 | **Serving mode (peg vs bottle) is flattened everywhere.** A 90ml peg line and a 90ml bottle sale sum into one row — no report separates "sold as pours" vs "sold as bottles". (May be deliberate — qty is in bill-line units.) | Low — needs business decision |
| H5 | **TP vs Non-TP doesn't nest brands.** Pool → flat item list; inside TP the same brand appears once per size with no fold. | Low |
| H6 | **Purchases are flat.** supplier→invoice→line is a natural 3-level tree; currently only supplier-wise *grouping* exists, not nesting inside a panel. | Low |
| H7 | **Areas→Tables cross-nesting missing.** Area-wise and Table-wise are two separate flat reports; one `area → table` tree would cover both. | Low |
| H8 | **Reports hub is flat-per-group.** ~40 tiles under 8 group headers; liquor tiles are labeled but not visually sub-treed (e.g., Liquor → Registers / Margins / Pools). | Cosmetic |
| H9 | **Fold parity between screen & exports.** Category Details now folds on screen AND in docs — any new fold must update the `doc` rows in the same commit (the E2 lesson). | Process note |

---

## 4. Proposed canonical row-trees per report

### Item reports — bar items
```
Group (POS rail)          Hard Liquor ▾   ₹3,657 · 14 units
  └ Brand                 Classic Gold         ₹825
      └ Sizes             30×1 · 90×2 · 180×1
```
(family level optional — show only when a group contains >1 family, else skip a redundant level)

### Item reports — food items
```
Group (POS rail)          Food ▾   ₹2,720 · 9 units
  └ Item                  Chi Masala           ₹170
```
(no Sizes column, no family, no fold — brand keying on food is a no-op anyway)

### Recommended applications

| Report | Add level(s) | Difficulty |
|---|---|---|
| Item-wise Sales | brand fold + `sizes` chip column (reuse `foldBrands` — extract to shared util, it is already needed in 2 panels) | Low — same data, pure render |
| Liquor Margin | brand → size fold; keep margin columns per size row | Low — backend already sends `brand_name` + `bottle_size_ml` |
| TP vs Non-TP | family → brand inside each pool | Medium — needs `liquorFamilyOf` on rows |
| Stock Snapshot | bar: family → brand → size; kitchen: flat | Medium — two row shapes in one table |
| Areas / Tables | area → table single report | Medium — merge or cross-link panels |
| Purchases | supplier → invoice sub-rows | Low — data already nested in service |
| VAT / Item Recipe | brand → size fold | Low |
| Excise / Daily Bar Register | **none — statutory layout is already the correct hierarchy** | — |
| All flat money-axis reports (Daily, Bills, Payment, GST, Discount, Voided, Rate-overrides, Khata, Waiter, Expenses) | **none** — their axis isn't items | — |

---

## 5. Rendering / UX notes for implementation

- **Extract `foldBrands` + `sizesText`** from `CategorySalesPanel.jsx` into `posUtils` (or a new `reportUtils`) — Item-wise, Liquor Margin, TP-sales will reuse it verbatim.
- **Level indicators:** group = uppercase section label (existing pattern); brand = bold row; sizes = gray `ml×qty` chips — already the visual grammar from the Details fold.
- **Fold vs expand:** current fold shows sizes inline in one cell — no expander needed. If per-size rate/margin detail is wanted later, an expand arrow can lift `sizes[]` into sub-rows without changing the fold.
- **Counts:** chips should count **brands** after folding (not sold SKUs) or label clearly — 'ITEMS 27' currently counts SKU lines.
- **Export parity:** every fold must write the same `label + sizesText` row into `reportDoc`/`reportDocMulti` — verified working on Category Details.
- **Bar-only columns:** Sizes/Family columns should be dropped (not just emptied) when a table contains only non-bar rows — an all-food group renders cleaner as a 3-column table.
- **Keep `brandRowsSort` for flat panels** — panels that stay flat (e.g., Bill-wise) shouldn't grow a tree just because the helper exists.

---

## 6. Risk map — do not tree these

- **Excise registers** — FLR-3A/FLR-4/chatai/litre section→size→brand grids are statutory documents; re-folding changes filed formats.
- **Daily Bar Register** — TP/NTP pool order is register-prescribed.
- **EOD multi-table doc** — section order is operator-flow order.
- **Bill-wise / audit ledgers** — chronological flatness is the point.

---

## 7. Suggested implementation order (when approved)

1. Extract `foldBrands`/`sizesText` → shared util (one-liner each, unblocks everything).
2. Item-wise Sales — apply fold (biggest visual win, matches Details).
3. Liquor Margin — brand → size fold keeping margin columns.
4. TP vs Non-TP — family→brand inside pools.
5. Stock Snapshot — dual-chain (bar tree / kitchen flat).
6. Purchases / Areas — nesting if wanted.
7. Hub sub-grouping (Liquor → registers/margins/pools) — cosmetic, last.

**Estimated:** steps 1–4 are pure renderer work on existing data — no IPC/schema changes. Step 5 needs `item_type` on stock rows (may already be present).
