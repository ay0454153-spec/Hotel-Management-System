# EXCISE_EXPORT_FINAL_FORENSIC_AUDIT.md

**HOTELBARDOST — FINAL EXCISE EXPORT / REPORTING FORENSIC AUDIT**
Date: 2026-09-19 · READ-ONLY audit · No code, schema, data, or migration changes were made.

---

## 1. Executive Summary

The client supplied four reference PDFs produced by their current excise software ("Software :8890443446", licensee HOTEL DEEPAK, FL-III-697). They define **three distinct report shapes**:

| Reference | Period | Form/Name | Structure | Size columns | Key fields |
|---|---|---|---|---|---|
| `brandwise.pdf` | Daily (From=To) | `FL -3A REPORT OF: Spirits Indian Made` | Brand rows × size grid | 11: 2000,1000,**500,750**,650,375,330,275,180,90,60 | T.P No., Opening/Receipt/Sale/Closing per size, per-classification Total, all brands incl. zero rows |
| `brandwise fermated.pdf` | Daily | `FL -3A REPORT OF:` ×3 stacked | Same grid, **3 classification sections per page**, each with own header + total | 10 (no 2000): 1000,500,750,650,375,330,275,180,90,60 | Same as above |
| `chatai from 1to 15.pdf` | Date range | `FL -3 [ See Rule 15[1]] REPORT` | **Date rows** (classification-level aggregates), running balances, empty "Bulk Liters" sub-row per date | 11 (same order) | T.P No. per receipt day, Total row, one page per classification |
| `dipak monthly.pdf` | Monthly | `Form F.L.R. 4 (See Rule 15[II])` | Fixed government matrix: rows = movement types, cols = per-classification size grid | Per-class fixed sets (see §5) | Opening, Received, Total, April-cumulative, Permit/Non-Permit ×3, Breakages/Uttage, Closing, signature |

**Headline findings:**

- **Two of the four UI tabs are dead.** `preload.js` exposes `excise:getChatai`, `excise:getFLR4`, `excise:exportChataiPDF`, `excise:exportFLR4PDF` — **no `ipcMain` handlers exist** for any of them. The "FL-3 Chatai" and "FLR-4 Matrix" tabs in `ExciseRegister.jsx` invoke handlers that were never registered.
- **The daily PDF's Sale columns are always empty.** `sales_breakdown` joins `stock_movements` on `reference_type='bar_order'`, but Phase-6 removed the bar_order consumption path — all liquor consumption now writes `reference_type='bill'`. The join matches nothing; `buildRegisterBuckets` fills Sale buckets only from `sales_breakdown`.
- **Grouping is by free-text `category`, not `excise_class`.** The register groups brands by `inventory_items.category` ("Whisky", "Beer"…). The client forms group by excise classification (Spirits Indian Made / Fermented / Mild / Wines Indian). `inventory_items.excise_class` + `origin` columns exist and are editable in `BarStock.jsx` but are **never read** by `excise.js`.
- **Size-column order differs.** Client: `2000,1000,500,750,650,…` (500 before 750). Ours (`REGISTER_SIZES`): `2000,1000,750,650,500,…`.
- **Bill-cancel restores create phantom receipts.** `ReversalService` → `addToCounter` writes `'in'` movements → counted as excise "Receipts" on cancel day. Conversely, purchase-cancel `'out'` reversals count as "Sales".
- **FLR-4 cumulative / permit / breakage rows have no data source** (details §13–§15).
- **No excise tests exist.**

---

## 2. Client PDF Reference Analysis

All four PDFs are landscape A4 (1008×612pt), licensee block: `HOTEL DEEPAK | FL -III- 697 | GAT No. 294/A, A/P Dhamani BELGAON TARHALE, Tal Igatpuri, Dist. Nasik`. Footer: `Software :8890443446` + `Page X of Y`.

### 2.1 `brandwise.pdf` (2 pages) — Daily FL-3A, brand-wise

- **Title:** `FL -3A REPORT OF:  Spirits Indian Made`; `Date From:- 10-Aug-2026  To:-10-Aug-2026` (same day).
- **Columns:** `Name | T.P No. | Opening Stock | Reciept Stock | Sale Stock | Closing Stock` — each stock group spans 11 size columns: `2000 1000 500 750 650 375 330 275 180 90 60` (note **500 before 750**).
- **Rows:** every configured brand (~60 rows incl. all-zero rows), alphabetical. T.P No. shows `---` when no receipt.
- **Values are unit counts per size** (e.g., Brown Man: opening `74` under 180, sale `10` under 90, closing `64` under 180).
- **Total row:** `Total:- Spirits Indian` with per-size sums.
- Page 2 continues rows without repeating the header block; ends with the Total row.

### 2.2 `brandwise fermated.pdf` (2 pages) — Daily FL-3A, multi-classification

- **Same grid**, but **three classification sections stacked on one page**, each repeating the full header + title:
  1. `FL -3A REPORT OF: Fermented Liquors` (14 brands, `Total:- Fermented Liquors`)
  2. `FL -3A REPORT OF: Mild Liquors` (5 brands, `Total:- Mild Liquors`)
  3. `FL -3A REPORT OF: Wines Indian` (continues onto p2, `Total:- Wines Indian`)
- **10 size columns** (no 2000): `1000 500 750 650 375 330 275 180 90 60`.
- **Conclusion for §3 of the brief:** ONE shared renderer with classification-specific data satisfies the client format — the client itself stacks sections. Separate rendering logic is NOT required; only a per-classification column-set difference (2000 col present for Spirits, absent for Fermented/Mild/Wines).

### 2.3 `chatai from 1to 15.pdf` (5 pages, last blank) — FL-3 period register

- **Title:** `FL -3  [ See Rule 15[1]] REPORT` + classification name; `Date From:-01-Aug-2026 To:-15-Aug-2026`.
- **Rows are DATES** (`1. Aug 2026`…`15. Aug 2026`), each followed by an (empty) **`Bulk Liters`** sub-row. Aggregation is **classification-level**, not per-brand.
- Running balances: each date's Opening = previous date's Closing; `Total:-` row sums Receipts and Sales per size.
- **T.P No. column shows a real number on receipt days** (`18339` on 12-Aug, Mild page) — TP is tied to the day's receipt, not the brand.
- One page per classification: Fermented, Mild, Spirits Indian Made, Wines Indian (p5 blank).
- Source terminology: the document calls itself **"FL -3 [See Rule 15(1)] REPORT"** — it is a date-wise stock register, NOT labelled "monthly FLR-4".

### 2.4 `dipak monthly.pdf` (16 identical pages) — Form FLR-4

- **Title:** `Form F.L.R. 4(See Rule 15[II])` — `Monthly Return of Trasactions of Foreign Liquor effected by Vendors ,Hotels , Club Licensee`. `N.B.:- No erasers are allowed. All Correction should be in Red ink.`
- **Header:** Name of the Licensee / Licence No. / Address / `Month of: August-2026`.
- **Column matrix (fixed government layout):**
  - **Spirits** — Imported `750, 375` | Indian Made `275, 2000, 1000, 500, 750, 375, 180, 90, 60, 50`
  - **Wine** — Imported `750, 375` | Indian Made `330, 750, 375, 180`
  - **Fermented Liquor** — `650, 500, 330, 275`
  - **Mild Liquor** — `650, 500, 330, 275`
  - **Bitters** | **Rem.**
  - All headed `No.of Bottles` / `ml.`
- **Rows:** Opening Balance of the Beginning of the Month · Received During The Month · `Total:-` · **Received From the 1st April to end of the Current of Month** · `* Permit Holder Sold # / Non-Permit Holder during the Current Month` · `… during the Corresponding Month` · `… during 1st April to end of Current Month` · **Breakages and Uttage During the Current Month** · Closing Balance at the end of Current Month.
- **Footnotes:** `* Applicable to sale of Spirits, Wines And Fermented Liquors only` / `# Applicable to Sale of Mild Liquors Only`. `Date From:-01-Aug-2026 To31-Aug-2026` + `Signature of Licensee or his Authorised Agents`.
- **In the sample:** April-cumulative, corresponding-month, April-cumulative-sold, and Breakages rows are **empty**; only Opening / Received / Total / current-month Permit-NonPermit / Closing carry values.

---

## 3. Daily Brand-wise FL-3A Audit (vs `brandwise.pdf` + `fermated.pdf`)

| Client expectation | Observed in PDF |
|---|---|
| Title | `FL -3A REPORT OF: <classification>` per section |
| Brand rows | All configured brands, incl. zero-activity rows |
| TP | `---` when none; real TP on receipt |
| Size columns | 11 for Spirits (2000…60, 500 before 750); 10 for Fermented/Mild/Wines (no 2000) |
| Stock groups | Opening / Reciept(sic) / Sale / Closing, per size |
| Classification sections | Stacked per page, each with own header + `Total:- <class>` |
| Date | `Date From:- DD-Mmm-YYYY To:-DD-Mmm-YYYY` |
| Footer | `Software :8890443446`, `Page X of Y` |
| Page breaks | Continuation pages do not repeat the header block |

**Current HotelBarDost daily PDF** (`buildDailyPdfHtml`): `FORM F.L.R. - 1A/2A/3A` title, groups by `inventory_items.category` (e.g. "WHISKY"), 11 sizes in our order, per-size buckets, category + grand totals. **Differences that matter:** wrong grouping axis (category vs excise class), size order, no per-classification page/section titles in client wording, Sale buckets empty (defect, §7), no `Software`/page footer, header repeats differently.

## 4. Period/Date-wise FL-3 Audit (vs `chatai.pdf`)

Client report = **date-rows × size-grid per classification**, running balances, per-day TP, `Bulk Liters` sub-row (empty in sample), `Total:-` row. **Nothing in current code produces this** — the "FL-3 Chatai" tab calls a non-existent `excise:getChatai` handler; its fallback UI renders a `date → bulk_liters` list that cannot load. The underlying computation (per-day in/out sums per item) already exists inside `getDailyRegisterData` and can be re-aggregated by date × classification.

## 5. Monthly FLR-4 Audit (vs `dipak monthly.pdf`)

Field-by-field support classification:

| FLR-4 field | Status | Notes |
|---|---|---|
| Licensee / Licence / Address / Month | **SUPPORTED** | `settings`: restaurant_name, excise_licence_number, excise_address, excise_district |
| Spirits Imported 750/375 cols | **PARTIAL** | `origin='imp'` exists on items; no data seeded/verified |
| Spirits IM size set (275,2000,1000,500,750,375,180,90,60,50) | **PARTIAL** | `bottle_size_ml` free integer; `50` not in our REGISTER_SIZES |
| Wine Imported / IM size sets | **PARTIAL** | same as above |
| Fermented / Mild size sets (650,500,330,275) | **PARTIAL** | excise_class values exist (`fermented`,`mild`) but unused by queries |
| Bitters column | **PARTIAL** | `excise_class='bitters'` selectable; unused |
| Rem. column | **SUPPORTED** | static/blank |
| Opening Balance of Month | **SUPPORTED** | back-calc from current_stock + movements (already implemented) |
| Received During Month | **SUPPORTED** | sum of `'in'` movements in range (implemented) |
| Total row | **SUPPORTED** | arithmetic |
| Received From 1st April→current | **PARTIAL** | movements history exists; no FY boundary logic; empty in client sample |
| Permit/Non-Permit sold — current month | **NOT SUPPORTED** | see §12 — capture path optional, attribution unreliable |
| Permit/Non-Permit — corresponding month | **NOT SUPPORTED** | same + "corresponding month" definition needs client confirmation |
| Permit/Non-Permit — April cumulative | **NOT SUPPORTED** | same |
| Breakages and Uttage | **NOT SUPPORTED** | no first-class data source (§14) |
| Closing Balance | **SUPPORTED** | implemented |
| Signature / footnotes / Date From-To | **SUPPORTED** | static layout |

## 6. Monthly "Month-wise" Requirement (Option A)

Brand → classification → bottle size → opening/receipts/sales/closing for a selected month: **computable today** — `getMonthlyStatementData` already produces brand × bottle_size × {opening, purchased, sold, closing}. Missing: classification grouping (uses `category`), per-classification size sets, FLR-4 row semantics (Total, cumulative, permit, breakage rows).

## 7. Monthly "Litre-wise" Requirement (Option B)

- **Bottle size source:** `inventory_items.bottle_size_ml` (integer, default 750) — reliable per item.
- **Quantity source:** `stock_movements.quantity` in bottle units (fractional for peg sales).
- **Conversion:** `qty × bottle_size_ml / 1000` = bulk litres — trivially computable for opening/receipts/closing.
- **Sales in litres:** consumption already stored as fractional bottles → same conversion works.
- **Peg-level sales:** `bill_items.peg_size_ml` + `menu_items.peg_size_ml` exist; `qty × peg_ml` = exact sold ml — even more precise.
- **Supported sizes observed in client files:** 2000,1000,750,650,500,375,330,275,180,90,60 (+50 in FLR-4 Spirits IM grid). No others demonstrated — do not invent.
- **Structure:** SOURCE-DOCUMENT basis — the chatai shows a `Bulk Liters` row per date (empty), and FLR-4 is bottle-count based. The client's files do **not** demonstrate a litre-wise monthly layout; the requirement "litre-wise monthly export" comes from the brief, not the PDFs. **TECHNICAL INFERENCE:** total litres by brand × classification is the natural fit; exact structure needs client confirmation.

## 8. Current HotelBarDost Architecture

```
ExciseRegister.jsx (4 tabs: daily | monthly | chatai | flr4)
  → window.api.excise.* (preload.js — 9 methods exposed)
  → ipcMain 'excise:*' (electron/ipc/excise.js — only 5 registered)
      → getDailyRegisterData(db, date)        [derived from stock_movements]
      → getMonthlyStatementData(db, yr, mo)   [derived from stock_movements]
      → getDateRange
      → exportDailyPDF / exportMonthlyPDF     [HTML → printToPDF via offscreen BrowserWindow]
  → CSV export: renderer-side Blob (daily + monthly only)
  → Print: window.print() with @media print CSS
```

**Data flow:** `stock_movements` is the single ledger. `purchased_today` = Σ `'in'` on date; `sold_today` = Σ `'out'` on date; `opening` = `current_stock + outAfter − inAfter − inOnDate + outOnDate`; `closing` = opening + purchased − sold. `purchase_details` joins movements→purchase_items→purchases→suppliers for TP/invoice. `sales_breakdown` joins movements→bar_orders→bar_order_items→menu_items (peg ml) — **dead join** (§1).

## 9. Data Lineage

- **Receipts:** `PurchaseService.confirmPurchase` → `StockService.addToStore` → `'in'` movement (`reference_type='purchase'`, `reference_id`, `purchase_item_id`). Also `'in'`: `addToCounter` (bill-cancel restores, ref `'reversal'`), manual `inventory:recordMovement` `'in'`.
- **Sales:** `StockConsumptionService._consumeViaCounter` → `consumeFromCounter` → `'out'` movement (`reference_type='bill'`, `bill_item_id`, `order_item_id`), qty = `quantity × peg_size_ml / bottle_size_ml` (fractional bottles). Also `'out'`: purchase-cancel reversals (ref `'purchase'`), manual `'out'`.
- **Transfers:** `issue_to_counter` / `return_to_store` — NOT counted by excise (different movement_type) — correct.
- **Adjustments:** `movement_type='adjustment'` sets absolute stock — **invisible** to the register (neither in nor out).
- **Reversals:** `is_reversal`, `related_movement_id`, `reversal_group_id` tracked; excise queries do not filter them.

**Authoritative source for excise:** `stock_movements` + `inventory_items.current_stock` (for back-calculated opening). `store_stock`/`counter_stock` split is irrelevant to the register (it reports total stock). Legacy `current_stock` = store+counter — consistent.

## 10. Brand/Size Mapping Audit

| Mapping | Status | Detail |
|---|---|---|
| Brand | **SAFE** | `inventory_items.name` (one row per brand+size SKU) |
| Classification | **PARTIAL** | `excise_class` (spirits/wine/fermented/mild/bitters) exists + editable — but reports use free-text `category`; items may have `excise_class=NULL` (auto-from-category never implemented in reports) |
| Origin (Imported/IM) | **PARTIAL** | `origin` column exists; unused; default assumed IM |
| Bottle size | **SAFE** | `bottle_size_ml` per item |
| Sale → brand+size | **PARTIAL/AMBIGUOUS** | Consumption is fractional-bottle on the item (exact). But client registers count **units in the serving-size column** (e.g., sale `10` under 90 while stock drops `10` under 180 — see Brown Man row). Our `sales_breakdown` maps `peg_size_ml`→nearest register size and adds `totalMl/mappedSize` units — a different convention, and currently dead anyway. **Client confirmation required: are size-column sales bottle-units of that size, or peg/serving counts?** |
| Receipt → brand+size+TP | **SAFE** | `purchase_items.inventory_item_id` + `purchases.tp_number` |

## 11. TP Audit

- Stored: `purchases.tp_number`, `tp_date`, `manual_tp_no`; per-line `purchase_items.tp_no`.
- Traceability: `stock_movements(reference_type='purchase', reference_id=purchase_id)` → `purchase_items` → `purchases` — a receipt CAN be traced to its TP.
- Daily report shows TP per brand via `purchase_details` (deduped join). Multiple TPs same brand/day → joined `, ` — granularity preserved as a list; **which single TP to display is not defined** (client PDF shows one TP per date row in chatai; multiple-TP days are an ambiguity to confirm).
- `excise_exempt` purchases (v28, added this session) are excluded from on-date buckets incl. `purchase_details` — TP hidden by design.

## 12. Permit / Non-Permit Audit

- Schema path exists: `customers.permit_holder` + `permit_number`; `orders.customer_id`; `bills.customer_id` (+ immutable snapshots).
- **BUT:** attaching a customer is optional at POS; walk-in bar sales carry no customer → permit status unknowable for a large share of sales. The FLR-4 distinction cannot be produced reliably from current capture.
- The client sample itself shows values only in the current-month row; whether the number shown is permit or non-permit is ambiguous from the document.
- **Verdict: NOT CURRENTLY SUPPORTED — requires client decision** (mandatory customer-permit capture at billing, or a bill-level permit flag). Do NOT infer from name/phone/group/Khata.

## 13. Breakage / Uttage Audit

- No table, movement type, or reason convention for breakage/uttage anywhere in schema or code.
- `movement_type='adjustment'` exists but sets absolute stock and is invisible to the register; `reason` column exists but excise queries ignore it; a manual `'out'` would be indistinguishable from a sale.
- **NOT CURRENTLY SUPPORTED** — needs a first-class capture (e.g., `reason='breakage'` on `'out'` + excise separation, or a dedicated movement type). No workaround implemented (per audit rules).

## 14. April-to-Current Cumulative Audit

- All movement history is timestamped → April-1→month-end sums are computable per item/size.
- **No financial-year setting exists**; nothing configurable. FY start would be hardcoded (April 1, Indian excise year) — needs client confirmation.
- Historical sufficiency: cumulative figures are only as good as movement history depth; pre-system stock exists only as opening balances — first-year cumulative receipts will undercount if the client had pre-April purchases outside the system.
- Client sample leaves these rows empty — possibly acceptable to ship empty initially. **Confirm with client.**

## 15. Zero-Row / Brand-List Behavior

- Client PDFs print **all configured brands** including all-zero rows.
- Current `getDailyRegisterData`/`getMonthlyStatementData` select **all `is_liquor=1` items** with no activity filter → **matches client behavior** (GREEN).

## 16. PDF Layout Comparison

| Aspect | Client | Current |
|---|---|---|
| Orientation/size | A4 landscape | A4 landscape ✓ |
| Title | `FL -3A REPORT OF: <class>` / `FL -3 [Rule 15(1)]` / `Form F.L.R. 4` | `FORM F.L.R. - 1A/2A/3A` / `Form FLR-4` (different naming) |
| Licence block | Name + FL-III-697 + full GAT address | name + licence no + type (address via excise_address) |
| Date | `Date From:- … To:- …` | single `Date :` |
| Sections | per-classification, stacked, own header+total | per-category text, `S. <CAT>` totals |
| Size cols | 11 (500 before 750) / 10 (no 2000) / fixed FLR-4 sets | always 11, our order |
| Footer | `Software :8890443446`, `Page X of Y` | none |
| Signature | FLR-4 signature line | "Prepared by ___" |
| Density | very dense 8px grid | similar density |

## 17. Export Architecture Assessment

Target architecture (one authoritative dataset → 3 renderers) is **feasible**: `stock_movements` already holds everything needed for daily/period/monthly-bottle/litre outputs. Current duplication: daily and monthly each re-implement the same in/out/opening/closing queries per brand (4+ near-identical query blocks per function). A single "excise dataset" function (item × date-range → movements) could feed all renderers — but per audit rules, no refactor was done. The missing piece is not data but **classification-aware aggregation + the dead sales join + 4 missing handlers**.

## 18. Safety / Historical Data

All required outputs are derivable from existing `stock_movements`/`purchases`/`bill_items` — **no historical rewrite needed** for daily, FL-3 period, month-wise, or litre-wise reports. New capture needed only for: breakage/uttage (new reason/type — additive), permit sales (capture going forward; historical permit split impossible), excise_class backfill for existing items (operator task, not migration). `excise_exempt` (v28) is additive and consistent with this design.

## 19. Test Coverage

- **No excise-dedicated test file.** Incidental mentions only (`phase6.kot-bar-stock-safety` ×6, `phase7.bill-cancellation` ×4, `phase4.billing` ×3, `billing.partial-multibill` ×3, `khata-customer-sharing` ×3, `phase8.payment-khata` ×2, `phase5.purchase` ×1, `menu-pos-acceptance` ×1).
- **Missing before implementation:** register math (opening/receipts/sales/closing identity), sales→size bucketing, classification grouping, TP display, exempt-purchase exclusion, litre conversion, FLR-4 row semantics, PDF HTML snapshot.

## 20. Gap Matrix

| Feature | Client expectation | Current | Data source | Status | Gap | Complexity | Client confirm? |
|---|---|---|---|---|---|---|---|
| Daily FL-3A brand-wise | per-class sections, size grid, TP | exists, wrong grouping, empty Sale cols | stock_movements | **YELLOW** | class grouping, sales join→'bill', size order, section titles | Medium | No |
| FL-3 period (chatai) | date rows × class, running bal, Bulk Liters row | handler missing | stock_movements | **YELLOW** | new aggregation + handler + renderer | Medium | Bulk-litres semantics |
| Monthly month-wise | brand×size×class month totals | exists (brand×size only) | stock_movements | **YELLOW** | class grouping + size sets | Low-Med | No |
| Monthly litre-wise | bulk-litre summary | absent | movements × bottle_size_ml | **YELLOW** | conversion + layout | Low | Layout structure |
| FLR-4 matrix | fixed govt grid | absent (dead tab) | movements + excise_class/origin | **RED** | full renderer + class/origin data quality | High | Column sets per class |
| FLR-4 April cumulative | receipts/sold Apr→month | absent | movements (computable) | **YELLOW** | FY boundary logic | Low | FY start + ship-empty? |
| FLR-4 corresponding month | prior-period sold | absent | movements (computable) | **YELLOW** | definition unclear | Low | Definition |
| Permit/Non-permit sold | split sales by permit | absent | customers.permit_holder (optional link) | **RED** | capture not enforced; historical impossible | High | Yes — capture policy |
| Breakages/Uttage | row in FLR-4 | absent | none | **RED** | new capture needed | Medium | Yes — workflow |
| TP display | per receipt/day | works (daily), join OK | purchases.tp_number | **GREEN** | multi-TP display rule | Low | Multi-TP rule |
| Zero-brand rows | print all | matches | inventory_items | **GREEN** | none | — | No |
| Direct (no-TP) purchases | hidden from excise | implemented (v28) | purchases.excise_exempt | **GREEN** | none | — | No |
| Bitters/Rem columns | FLR-4 cols | data possible | excise_class='bitters' | **YELLOW** | unused in queries | Low | No |
| 50ml size | in FLR-4 Spirits grid | not in REGISTER_SIZES | bottle_size_ml | **YELLOW** | add size to sets | Low | No |
| Sales size-column semantics | units in serving-size col | fractional-bottle + dead join | bill_items.peg_size_ml | **RED** | convention mismatch | Medium | **Yes — critical** |

## 21. Client Confirmation Items

1. **Sales column semantics** — does a 90ml sale decrement the brand's bottle column 1:1 (unit convention) or by volume (0.5 of a 180ml bottle)? The sample implies unit-count; our ledger is volume-exact.
2. **Bulk Liters rows** — always empty in samples; required to fill? Per classification or per size?
3. **Permit/Non-permit** — how should the client capture permit status per sale? Is shipping those rows empty acceptable (as in their own sample)?
4. **Breakage/Uttage** — desired capture workflow (adjustment reason? dedicated entry?).
5. **Corresponding month** — same month last year, or previous month?
6. **April cumulative** — confirm FY = April–March; acceptable to compute from system history only?
7. **Litre-wise layout** — brand×class totals, or another structure? Not demonstrated in supplied files.
8. **Classification mapping** — confirm category→excise_class mapping for existing items (data-entry task).
9. **Multiple TPs per brand/day** — display rule.
10. **Report naming** — client forms say `FL-3A` / `FL-3 [Rule 15(1)]` / `F.L.R. 4`; current titles differ.

## 22. Implementation Readiness & Recommended Sequence

Answers to the brief's final questions:

1. **Daily FL-3A from existing data?** Yes — data is sufficient; needs grouping-by-excise_class, sales-join fix (`reference_type='bill'` + `bill_items.peg_size_ml`), size-order/column-set alignment, section titles.
2. **Exact changes:** new classification-aware dataset builder; fix/replace `sales_breakdown`; per-class size sets (11 vs 10); header/footer text; register the 4 missing IPC handlers or remove dead preload/UI.
3. **Monthly month-wise?** Yes — extend `getMonthlyStatementData` with class grouping + size sets.
4. **Unsupported FLR-4 fields:** permit/non-permit rows (capture), breakages/uttage (capture), April-cumulative + corresponding-month (computable but undefined semantics), Imported columns (origin data quality).
5. **Litre-wise?** Yes, reliably — `qty × bottle_size_ml/1000`; layout needs client sign-off.
6. **UI options:** Monthly export → two modes: "Month-wise (bottles)" and "Litre-wise (bulk litres)"; plus FLR-4 matrix as third.
7. **Reusable:** movement queries, opening/closing back-calc, PDF pipeline (`exportPdfFromHtml`), settings/meta, exempt filter.
8. **New aggregation:** classification×date dataset (FL-3), class×size matrix (FLR-4), litre conversion layer.
9. **New capture:** breakage/uttage reason-or-type; permit-per-sale enforcement (optional); excise_class/origin data completion.
10. **Client confirmation:** items in §21 — especially sales-unit semantics, permit policy, breakage workflow, litre layout.

**Suggested sequence:** (a) fix dead handlers + sales join → correct daily FL-3A; (b) classification-aware dataset → FL-3 period + month-wise; (c) litre-wise mode; (d) FLR-4 matrix with supported rows, empty unsupported rows per client sample; (e) breakage + permit capture if client requires populated rows.

---

## Audit Closure

- **Files inspected:** `electron/ipc/excise.js`, `electron/ipc/purchases.js`, `electron/ipc/inventory.js`, `electron/ipc/bar.js`, `electron/preload.js`, `services/commercial/PurchaseService.js`, `services/commercial/StockConsumptionService.js`, `services/commercial/ReversalService.js`, `services/commercial/BillingTransactionService.js`, `services/stock/StockService.js`, `database/schema.js`, `database/db.js`, `database/phase1_foundation_migrations.js`, `database/phase5_purchase_migrations.js`, `database/phase8_excise_exempt_migrations.js`, `src/screens/ExciseRegister.jsx`, `src/screens/Purchases.jsx`, `src/screens/BarStock.jsx`, `src/components/purchases/PurchaseHeader.jsx`, `src/components/shared/Input.jsx`, `tests/` (23 test files listed, excise mentions grepped).
- **PDFs inspected:** all 4 client files, rendered page-by-page (25 pages) + text-layer extraction.
- **Code paths:** UI→preload→IPC→queries→HTML/PDF→CSV/print, full trace documented §8–§9.
- **DB/schema:** `inventory_items`, `stock_movements`, `purchases`, `purchase_items`, `bill_items`, `menu_items`, `bar_order_items`, `customers`, `bills`, `orders`, `settings` — columns verified via schema + migrations.
- **Source code modified:** **NO**
- **Database/data modified:** **NO**
- **Migrations run:** **NO**
- *(Note: `PHASE_AUDIT_PDFS/` contains only rendered PNG/TXT copies of the client PDFs for inspection — no source files were altered. `pymupdf` was pip-installed to render the PDFs.)*
