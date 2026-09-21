# EXCISE_FINAL_COMPLIANCE_IMPLEMENTATION_PLAN.md

**HOTELBARDOST — FINAL EXCISE COMPLIANCE + EXPORT IMPLEMENTATION PLAN**
Date: 2026-09-19 · SECOND-STAGE VERIFIED PLAN · READ-ONLY — nothing was implemented, modified, or migrated.
Builds on: `EXCISE_EXPORT_FINAL_FORENSIC_AUDIT.md` + 4 client PDFs + official Maharashtra excise sources.

---

## 1. Executive Summary

Official verification **simplifies** this project substantially:

- The client's four PDFs map cleanly onto three official instruments: **FLR-3A** (daily brand-wise, Rule 16A), **FLR-3** (monthly date-wise register, Rule 15(i) — the "chatai"), and **FLR-4** (monthly return, Rule 15(ii)).
- The client's confirmed sale-size rule (peg sale stays under the source bottle's size column) is **compatible** with the official FLR-3A structure — the form is silent on peg attribution, so the client decision is the controlling spec. Conveniently, `stock_movements.quantity` already stores exactly the right number (fractional bottles of the source item).
- The FLR-4 **permit/non-permit split is column-driven by liquor category** (footnotes: `*`=spirits/wines/fermented, `+`=mild) — it is derivable from `excise_class` and does **not** require per-customer permit capture for FLR-4. (FLR-6 is a separate daily register — see §7.)
- Three client-PDF features are **not in the official forms**: the "Corresponding Month" row, the "Breakages and Uttage" row, and the Bitters/Rem. columns. They are client-software additions — keep blank or confirm, do not invent data.
- **No migration is required.** All data needed for the official reports already exists (`stock_movements`, `purchases`, `bill_items`, `inventory_items.excise_class/origin/bottle_size_ml`, `stock_movements.reason`). Implementation is additive and export-only.
- Two defects must be fixed for correctness: the dead `sales_breakdown` join (`reference_type='bar_order'` → should be `'bill'`) and reversal movements polluting receipts/sales.

## 2. Client Decisions Incorporated

| # | Decision | How the plan applies it |
|---|---|---|
| 1 | Peg sale stays under source bottle size (180ml bottle → 90ml peg ⇒ Sale under 180 col) | Sale column = item's own `bottle_size_ml`; value = Σ `stock_movements.quantity` (already fractional bottles). The peg→nearest-size mapping is dropped. |
| 2 | Simple litre-wise monthly option | One supplementary management report: Month → classification → brand → opening/receipt/sale/closing litres. Layout marked CLIENT-CONFIRMATION — not a statutory form, labelled as such in output. |
| 3 | Intentionally blank fields stay blank | Field classification REQUIRED / OPTIONAL / INTENTIONALLY BLANK / NOT SUPPORTED applied per report (§6, §8, §10). Bulk Litres, Corresponding Month, Breakages rows render blank unless client confirms otherwise. |
| 4 | Breakage/uttage — simple, no new screen | Reuse existing `inventory:recordMovement` 'out' + `reason` (column exists). Excise separates `reason='breakage'` from sales. No new screen, no new subsystem. |
| 5 | FLR-4 rows not assumed mandatory | Each row verified against official form (§6). Non-official rows default to blank pending client confirmation. |

## 3. Official Maharashtra Sources Reviewed

| Source | Reference | URL | Status |
|---|---|---|---|
| Maharashtra Foreign Liquor (Sale on Cash, Register of Sales, etc.) Rules, 1969 | Rules 15, 16A + Forms FLR-1..11 | `myexcise.net/book/52` (full verbatim bilingual text, 30 amendments tracked, sourced from the printed 2023 Maharashtra Excise Manual) | **Primary** — secondary host, verbatim rule/form text |
| Maharashtra Excise Manual Vol-I (official PDF) | Para 88 = the 1969 Rules, pp. 813+; forms ~pp. 828–836 | `stateexcise.maharashtra.gov.in/Pdf/Maharashtra_Excise_Manual_Vol-I.pdf` | **Primary official** — confirms the ruleset is in the current published manual |
| Bombay Foreign Liquor Rules, 1953 | Rules 44–46B (FL-III hotel licence) | `stateexcise.maharashtra.gov.in/1138/Foreign-Liquor` (official download list) | **Primary official** |
| FL-III licence page | Licence for sale at restaurant/hotel of imported + IMFL, granted u/r BFL Rules 1953 | `stateexcise.maharashtra.gov.in/1179/FL-III` | **Primary official** |
| Amendment Rules 2021 / 2022 | BPA.0819/C.R.146/EXC-2; BPA 1221/C.R.230/(2)/EXC-2 | Gazette links via myexcise.net/book/52 | Reviewed — relate to licence conditions/tasting rooms, **no FLR form changes found** |
| 2019 exemption order | BPA-0619/CR-101/EXC-2 — exempts FL-II/FL-III/FL-BR-II from rules 9A & 10 | via myexcise.net | Reviewed — rules 9A/10 concern deposits/licence conditions, **not registers** |
| Nashik jurisdiction | Client premises: Tal. Igatpuri, Dist. Nashik → FLR-4 to Superintendent/District Inspector of State Excise, Nashik | stateexcise.maharashtra.gov.in | Context only |

**Limitation:** myexcise.net is a secondary host reproducing the official 2023 printed manual verbatim; the official manual PDF on stateexcise.maharashtra.gov.in confirms the same ruleset (Para 88). Form layouts were taken from the manual's printed form text. Where the client's software format exceeds the official form, this is reported as CLIENT FORMAT, not error.

## 4. FL-3A Legal/Format Verification (Rule 16A)

**Official rule (verbatim):** "Every holder of a Trade and import License, vendor license and Hotel or Club license shall maintain additional register in form FLR-3A … correct **brandwise** stock and accounts of that day's transactions of **each brand** of foreign liquor in stock." — Rule 16A, inserted G.N. 31-8-2001.

**Official form FLR-3A:** `Name of Licence | Month | Year | Kind of Licence and Number | Date` header; columns `Name of the Brands | T.P. No. | Opening Balance | Receipt | Sale | Closing Balance`; each stock group spans sizes **1000, 500, 750, 650, 375, 330, 325, 180, 60 (M.L.)**; Signature of the Licensee.

| Element | Official | Client PDF | Verdict |
|---|---|---|---|
| Brand-wise daily | Required | Yes | Match |
| T.P. No. column | Required | Yes (`---` when none) | Match |
| Opening/Receipt/Sale/Closing per size | Required | Yes | Match |
| Size set | 9 sizes incl. **325** | 11 sizes: +2000, +275, +90, **no 325** | Client-expanded — controlling format is client's (accepted by their excise office); note 325-vs-275 difference |
| Classification sections | Form is per-register; client stacks per class | Spirits IM / Fermented / Mild / Wines Indian | Client format — reasonable presentation of one register per class |
| **Peg-sale size attribution** | **Silent** — form has only "Sale" per size | Client decision: sale stays under source bottle size | **Official source silent → client's confirmed rule is the controlling spec** |
| Bottle vs peg distinction | Silent | Unit counts per size | Same — silent; client rule controls |

**Sale-size semantics (client decision #1) — verified consistent:** nothing in Rule 16A or Form FLR-3A requires peg sales to appear under the peg's ml column. Attributing the sale to the source bottle's size column (as a fractional bottle) is a lawful reading and matches "accounts of that day's transactions of each brand … in stock". The client's own sample showing a sale under the 90 column is explained by multi-size SKUs (a 90ml-bottle sale), not by peg attribution — and in any case the client's explicit decision now governs.

## 5. FL-3 / Rule 15 Verification (the "chatai")

**Official rule (verbatim):** Rule 15(i) — "maintain a register in Form F.L.R. 3 … write everyday before the close of the licensed premises, correct accounts of that day's transactions of foreign liquor." Rule 15(ii) — submit FLR-4 monthly by the 7th.

**Official form FLR-3:** "Register of transactions of foreign liquor effected by … holder of vendor's/hotel/club licence No. … **during the month of** …" — **date rows 1–31**, three panels (Received / Sold / Closing Balance), classification columns: Spirits Imp+IM (750,375,180), Wines (750,375,180), Fermented (650,325,**Bulk litres** casks/kegs), Mild (650,325,**Bulk litres**). Footer rows: Total received, Opening balance, Grand total, Less sold, Closing balance; Signature + Remarks.

| Question | Conclusion |
|---|---|
| Is the client's "chatai" actually FL-3? | **YES** — date-rows × classification grid with running balances is exactly the FLR-3 structure. The client prints a date-range slice (1–15) of the monthly register. |
| Is date-wise reporting appropriate? | Yes — it is the prescribed structure (dates 1–31 are the rows). |
| Is "Bulk Liters" official? | **YES** — official FLR-3 has "Bulk litres" columns under Fermented and Mild (for casks/kegs/draught). Client's empty sub-row = no draught stock → **INTENTIONALLY BLANK** is correct. |
| Official size columns | 750/375/180 (spirits, wine), 650/325+bulk (fermented, mild). Client's expanded 11-size grid = client format. |
| Role of TP | **No TP column in official FLR-3.** Client's TP column is a software addition (borrowed from FLR-3A) — harmless, keep. |
| Opening/receipt/sale/closing | Running daily balances per classification — matches official panel structure. |

**Source-backed conclusion:** the chatai is FLR-3 (Rule 15(i)), NOT FLR-4. It is classification-level, not brand-level.

## 6. FLR-4 Legal/Format Verification (Rule 15(ii))

**Official form FLR-4** (verbatim structure): Name / Licence No. / Address / Month / Year; column matrix Spirits Imp (750,375,180) + IM (750,375,180), Wines (750,375,180), Fermented (650,325,Bulk litres), Mild (650,325,Bulk litres); rows:

| FIELD | OFFICIAL SOURCE | REQUIRED? | CURRENT DATA | SAFE TO POPULATE? | CLIENT CONFIRMATION? |
|---|---|---|---|---|---|
| Opening balance at beginning of month | FLR-4 row 1 | REQUIRED | `current_stock` + movement back-calc | Yes | No |
| Received during the month | FLR-4 row 2 | REQUIRED | Σ `'in'` (excl. reversals/exempt) | Yes | No |
| Total | FLR-4 row 3 | REQUIRED | arithmetic | Yes | No |
| Received from 1st April __ to end of current month | FLR-4 row 4 | REQUIRED (year blank filled by licensee) | movements history | Yes — from system history only; pre-system receipts unknowable | Confirm acceptable for first year |
| Sold to *permit-holders during month | FLR-4 row 5 (`*` = spirits/wines/fermented cols only) | REQUIRED | Σ `'out'` for those classes | Yes — **category-driven, no customer data needed** | Confirm reading (§7) |
| Sold to +non-permit holders during month | FLR-4 row 5 (`+` = mild cols only) | REQUIRED | Σ `'out'` mild class | Yes — same | Confirm reading |
| Sold to *permit/+non-permit from 1st April to end of current month | FLR-4 row 6 | REQUIRED | movements history | Yes | Same first-year caveat |
| **"Corresponding Month" row** | **NOT in official FLR-4** | CLIENT-SOFTWARE ADDITION | computable | Leave blank by default | **Yes — keep or drop?** |
| **Breakages and Uttage row** | **NOT in official FLR-4** | CLIENT-SOFTWARE ADDITION | none (until §8 workflow) | Blank until capture exists | **Yes** |
| Closing balance at end of month | FLR-4 final row | REQUIRED | back-calc | Yes | No |
| Bitters column | **NOT in official FLR-4** | CLIENT-SOFTWARE ADDITION | `excise_class='bitters'` possible | Blank unless client stocks bitters | Yes |
| Rem. column | **NOT in official FLR-4** | CLIENT-SOFTWARE ADDITION | n/a | Blank | No |
| Expanded size sets (2000,1000,500,275,90,60,50…) | Official: 750/375/180 + 650/325 | Client format | `bottle_size_ml` | Yes — render client's grid | No |
| Signature line / "No erasures" NB / Date From-To | Official | REQUIRED | static | Yes | No |

## 7. Permit / Non-Permit Verification

**Official basis:**
- Rule 15(iii)(b): hotel/club licensee keeps **FLR-6** — "record every day … the names of the permit holders to whom foreign liquor is sold … and their addresses, and permit numbers."
- Proviso: for **mild liquor** sales, only name/address/age/quantity is recorded in FLR-6 — remaining columns blank (no permit needed for mild liquor).
- FLR-6 form columns: Date, Name of purchaser, permit No./date/where granted, kind of permit, quantities in Lit.ml by category (Residents/Boarders × Spirits Imp/IM, Wines, Fermented, Mild), Signature, Remarks.
- FLR-4 footnotes: `*permit-holders` row applies to spirits/wines/fermented columns; `+non-permit holders` row applies to mild columns.

**Conclusion for FLR-4:** the permit/non-permit rows are **category-driven** — spirits/wine/fermented sales are permit-holder sales (purchase requires a permit under the Bombay Prohibition Act); mild-liquor sales are non-permit-holder sales. **HotelBarDost can populate both rows from `excise_class` alone — no per-customer capture needed for FLR-4.** This is the simplest compliant approach and matches the client's own PDF (single combined row, values under respective columns). *Residual uncertainty:* the form's compressed wording could alternatively be read as a true per-customer split — flagged for excise-office confirmation, but the footnote structure strongly supports the category reading.

**FLR-6 (separate obligation):** the daily permit-holder register IS a legal requirement for FL-III, and it DOES need purchaser name + permit number/date/where granted + litres by category. The client's four PDFs include no FLR-6 sample — likely maintained manually or in their old software. **Recommendation:** out of scope for this phase; offer later as an optional register (bill-level "permit-holder" flag + permit number on liquor bills — `customers.permit_holder/permit_number` already exist). Do NOT infer permit status from name/phone/Khata/group/table — capture explicitly if/when FLR-6 is built.

## 8. Breakage / Uttage Verification

- **Official position:** "Breakages and Uttage" does **not** appear in official FLR-3, FLR-3A, or FLR-4 forms, and no rule in the 1969 Ruleset prescribes a separate breakage register for FL-III. ("Uttage" = ullage — shortage/evaporation loss.) The client's FLR-4 row is a **software addition**, not a statutory field.
- **Official-source clarity:** the sources are silent → stated clearly per the brief. Physical stock losses still need honest accounting (stock must reconcile for closing balances), but no prescribed form/row exists.
- **Smallest safe workflow (recommended, not implemented):** reuse the existing `inventory:recordMovement` path — an `'out'` movement with `reason='breakage'` (the `reason` column already exists, migration 20). Excise queries then: sales = `'out'` **excluding** `reason='breakage'`; breakage row = `'out'` **with** `reason='breakage'`. Full audit trail via `stock_movements` (who/when/notes). No new screen — the BarStock movement/adjust UI gains a reason dropdown at implementation time. No conflation with sales; no hidden manipulation.
- **Client confirmation:** whether they want the row populated at all (their own sample leaves it empty).

## 9. April-to-Current Verification

- **Official:** FLR-4 explicitly contains "Received from 1st April ____ to end of the current month" and "Sold to … from 1st April ____ to end of current month" — **April 1 is the excise-year start** (Maharashtra excise year = April–March). REQUIRED fields.
- **Data:** computable from `stock_movements` (full timestamped history) — receipts = Σ `'in'` Apr-1→month-end; sold = Σ `'out'` same range, per class×size.
- **Caveat:** figures are only as deep as system history; pre-system April receipts are unknowable → first-year values may understate. The client's own sample leaves these rows empty — shipping them computed-or-empty is a client decision.

## 10. Corresponding Month Verification

- **Official:** the official FLR-4 has **no** corresponding-month row — only "during the month" and "from 1st April to end of current month". The client's middle row ("during the Corresponding Month") is a **client-software addition**.
- **Meaning:** cannot be established from official sources. Most likely "same month previous year" (common comparative in trade returns) — **unverified**.
- **Disposition:** `CLIENT / EXCISE OFFICE CONFIRMATION REQUIRED`. Default: render blank (client decision #3).

## 11. Monthly Litre-wise Verification

- **A. Official form?** No Maharashtra form matches a "litre-wise monthly" report. FLR-3/FLR-4 count bottles; only Fermented/Mild have "Bulk litres" (draught) columns.
- **B. Supplementary report?** Yes — lawful as an internal/management report **if not presented as a statutory form**. Output must carry a label like "Management summary — not a prescribed excise form".
- **C. Simplest structure:** Month → classification → brand → opening litres / receipt litres / sale litres / closing litres (litres = qty × `bottle_size_ml` / 1000). One flat table, one page per class or a single grouped table. **Layout = CLIENT-CONFIRMATION / PRESENTATION DECISION** — do not invent a statutory look. A classification-level total row is worth including since it mirrors the FLR-3 bulk-litre concept.

## 12. Brand / Classification Verification

| Field | Role | Verdict |
|---|---|---|
| `inventory_items.excise_class` | **Authoritative** classification (spirits/wine/fermented/mild/bitters) | Exists, editable in `BarStock.jsx`; **unused by excise.js** — must become the grouping key |
| `inventory_items.origin` | Imported vs Indian Made split (FLR-3/FLR-4 Imp/IM column groups) | Exists, editable; unused; default IM |
| `inventory_items.category` | Display fallback only | Free text ("Whisky") — currently mis-used as the grouping axis |
| `inventory_items.bottle_size_ml` | Size column placement | Reliable per item |
| `inventory_items.abv_percent` | Possible mild-vs-fermented discriminator | Exists; mild/fermented statutory threshold needs excise-office confirmation |

- **Missing values:** items with `excise_class=NULL` should fall back to a category→class guess for display **and** be surfaced on a data-quality list — NOT silently auto-classified in official output.
- **Data completeness:** unknown until queried — implementation includes a one-time operator review of liquor items (UI already supports the fields). **No backfill performed in this audit.**
- **Operator data correction required:** yes, for any item missing `excise_class`/`origin` — manual, via existing BarStock edit.

## 13. Size Matrix Verification

| Report | Official sizes | Client PDF sizes | Plan |
|---|---|---|---|
| FLR-3A (daily) | 1000,500,750,650,375,330,**325**,180,60 | 2000,1000,500,750,650,375,330,**275**,180,**90**,60 (+2000,275,90; −325) | Per-class sets matching client PDFs: Spirits 11-col; Fermented/Mild/Wines 10-col (no 2000) |
| FLR-3 (chatai) | 750,375,180 + 650,325,Bulk | same expanded 11-col + Bulk Liters row | Client grid + official Bulk-litres row |
| FLR-4 | 750,375,180 + 650,325,Bulk | per-class fixed sets incl. 50,275,2000 | Client's per-class sets verbatim |
| Litre-wise | n/a | n/a | no size columns (litres only) |

**Do NOT change `REGISTER_SIZES` globally.** Introduce per-report/per-classification column sets at implementation; `325` vs `275` discrepancy noted (official=325, client=275 — client's accepted format controls; flag to client).

## 14. Sales Calculation Verification

**Independent verification of the defect:** `excise.js` `sales_breakdown` joins `stock_movements.reference_type='bar_order'` → `bar_orders` → `bar_order_items` → `menu_items.peg_size_ml`. `bar.js` line ~134 comment confirms the V1 `'out'/'bar_order'` auto-deduct was **removed**; all liquor consumption now flows `bill → bill_items → StockConsumptionService._consumeViaCounter → consumeFromCounter` writing `'out'` with `reference_type='bill'`, `bill_item_id`, `order_item_id`. **Confirmed: the join is dead; PDF Sale columns render empty.**

**Correct lineage:** `stock_movements` (`movement_type='out'`, `reference_type='bill'`) ← `bill_items` (`peg_size_ml`, `bottle_size_ml`, `consumed_quantity`) ← `bills`.

**Required calculation under client rule:**
```
sale_units(item) = Σ stock_movements.quantity        -- already = qty × peg_ml / bottle_ml (fractional source bottles)
                 placed in column = item.bottle_size_ml
```
Example: 180ml item, two 90ml pegs → movements 0.5+0.5 → **Sale = 1.0 under the 180 column**. Never "2 under 90". Fractional values (0.5) will legitimately appear — display format (decimals vs rounding) is a client presentation decision.

## 15. Reversal / Cancellation Verification

| Event | Movement written | Current excise effect | Correct treatment |
|---|---|---|---|
| Bill cancellation | `'in'` via `addToCounter` (ref `reversal`, `is_reversal`/`related_movement_id` set) | Counted as **Receipt** — phantom | **Exclude reversal pairs**: filter `is_reversal=1` movements AND their `related_movement_id` originals → cancelled sale vanishes entirely |
| Purchase cancellation | `'out'` reversal (ref `purchase`) | Counted as **Sale** — phantom | Same — exclude pair → receipt vanishes |
| Manual `'in'` (`inventory:recordMovement`) | `'in'` no ref | Counted as receipt | Keep — genuine stock addition; optionally show under receipts without TP |
| Manual `'out'` | `'out'` no ref | Counted as sale | Keep unless `reason='breakage'` (→ breakage row) |
| `'adjustment'` | absolute set | Invisible | Stays invisible to in/out buckets (documented limitation) |
| `issue_to_counter`/`return_to_store` | transfer types | Not counted | Correct — internal transfers aren't excise events |

**Recommendation:** excise dataset builder excludes `is_reversal=1` rows and their linked originals (`related_movement_id`). Verify the flag is reliably set by `ReversalService` at implementation. Source evidence: `services/commercial/ReversalService.js`, `BillingTransactionService.cancelBill` (line ~343), schema cols `is_reversal`, `related_movement_id`, `reversal_group_id`.

## 16. Excise-Exempt Purchase Verification

- Current behavior (v28): `excise_exempt=1` purchases excluded from on-date receipt/TP buckets, included in after-date buckets → stock merges into next-day opening. Register stays internally consistent.
- **Official position:** TP (transport pass) is the lawful document for liquor movement; a no-TP purchase is stock that shouldn't show a receipt line with a TP. Rules don't bless "exempt" purchases — this is a **client-workflow feature**, not a statutory category.
- **Verdict:** behavior is reasonable and self-consistent; receipts shown = TP-backed purchases only. Flag to client: excise office may expect all physical receipts reflected — their call (they requested the feature). No change recommended.

## 17. Current HotelBarDost Architecture

Unchanged from forensic audit §8: `ExciseRegister.jsx` (4 tabs) → `preload.js` (9 methods, **4 with no handlers**) → `electron/ipc/excise.js` (5 handlers) → `stock_movements` ledger → HTML→`printToPDF` pipeline + renderer CSV + `window.print()`. Grouping by `category` text; `REGISTER_SIZES` fixed 11-col; `sales_breakdown` dead join; `excise_class`/`origin` unread.

## 18. Required Changes

| STEP | FILE(S) | CURRENT | TARGET | DATA SOURCE | CALCULATION | PDF OUTPUT | TEST | RISK | CLIENT CONFIRM |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `electron/ipc/excise.js` | `sales_breakdown` dead join | Sale = Σ `'out'` qty per item in own size col; excl. reversal pairs + `reason='breakage'` | stock_movements | §14 | Sale cols populated | A–H | Low | No |
| 2 | `electron/ipc/excise.js` | group by `category` | group by `excise_class` (+origin for Imp/IM), category fallback + unclassified list | inventory_items | — | per-class sections | J,K | Med (data quality) | mapping review |
| 3 | `electron/ipc/excise.js` | fixed REGISTER_SIZES | per-class size sets (§13) | static config | — | client-exact grids | E,S | Low | 325/275 |
| 4 | `electron/ipc/excise.js`, `preload.js` | 4 missing handlers | implement `getChatai`/`exportChataiPDF` (FLR-3 date-rows) + `getFLR4`/`exportFLR4PDF` | stock_movements | running balances; FLR-4 rows §6 | FL-3 + FLR-4 PDFs | M,N,P,S,T | Med | blank-row policy |
| 5 | `electron/ipc/excise.js` | — | litre-wise monthly dataset + PDF ("management summary" label) | movements × bottle_size_ml | qty×ml/1000 | litre report | O | Low | layout |
| 6 | `electron/ipc/excise.js` | reversals counted | exclude `is_reversal` pairs | stock_movements | §15 | clean receipts/sales | G,H | Low | No |
| 7 | `electron/ipc/inventory.js`, `BarStock.jsx` | reason unused by excise | `reason='breakage'` option on 'out'; excise separates it | stock_movements.reason | §8 | breakage row (if confirmed) | R | Low | Yes |
| 8 | `ExciseRegister.jsx` | dead tabs | wire chatai + FLR-4 previews; monthly mode selector | — | — | — | S,T | Low | No |

## 19. Minimal UX Plan

Keep the existing single screen + tabs. No new screens.

- **DAILY:** Date → FL-3A preview (per-class sections) → Export PDF / Print / CSV.
- **PERIOD (FL-3):** From/To → classification-sectioned date-row preview → Export PDF / Print.
- **MONTHLY:** Month → three mode buttons `[Month-wise] [Litre-wise] [FLR-4]` → preview → Export PDF / Print.
- **Breakage:** no screen — a "Reason" dropdown on the existing BarStock stock-movement/adjust dialog (`Normal` / `Breakage-Uttage`).
- **FLR-6:** not in this phase (manual register continues) — optional future tab.

## 20. Data/Migration Assessment

**No migration required.** Everything needed exists: `stock_movements` (type, qty, reason, is_reversal, related_movement_id, refs), `inventory_items` (`excise_class`, `origin`, `bottle_size_ml`, `abv_percent`), `purchases` (`tp_number`, `excise_exempt`), `bill_items` (`peg_size_ml`, `bottle_size_ml`), `settings` (excise_* keys). Implementation is **additive and export-only**: new queries + renderers + 4 handler registrations + one dropdown option. Stock ledger, billing, purchases, cancellations, history, backups, migrations — all untouched. Data-quality task (operator fills `excise_class`/`origin`) is manual via existing UI.

## 21. Test Plan

| # | Test | Expectation |
|---|---|---|
| A | 180ml item + 90ml peg sale | Sale 0.5 under 180 col; closing −0.5 |
| B | 180ml item + 60ml peg | Sale 0.333 under 180 col |
| C | 750ml item + 180ml peg | Sale 0.24 under 750 col |
| D | Multiple sales same brand/day | summed under source col |
| E | Multi-size brand (180+90 SKUs) | each item under own col |
| F | Purchase+sale same day | receipt+TP, sale, closing=open+rec−sale |
| G | Bill cancellation | sale+restore pair excluded; no phantom receipt |
| H | Purchase cancellation | receipt+reversal pair excluded; no phantom sale |
| I | Multiple TPs same day | TP display rule applied |
| J | Classification separation | items under correct class sections |
| K | Imported vs IM | origin split in FLR-3/4 column groups |
| L | Zero-activity brands | printed with zero rows |
| M | Month opening | = prior closing |
| N | April cumulative | Apr-1→month-end sums |
| O | Litre conversion | qty×ml/1000 exact |
| P | FLR-4 blank fields | corresponding-month/breakage/bitters blank per policy |
| Q | Permit/non-permit | class-driven split (spirits/wine/ferm → permit row; mild → non-permit) |
| R | Breakage (if approved) | `reason='breakage'` out → breakage row, not sales |
| S | PDF page breaks | multi-page totals/headers correct |
| T | Totals reconciliation | per-class + grand totals = row sums; opening+rec−sale=closing |

## 22. Risks / Unknowns

- **excise_class data completeness** — unknown until operator review; unclassified items need fallback + report.
- **Fractional-bottle display** — client PDFs show integers; peg sales produce decimals (0.5). Presentation decision.
- **FLR-4 permit-row reading** — category-driven reading is strongly supported by footnotes but compressed wording leaves residual doubt → excise-office confirmation advised.
- **Corresponding-month meaning** — unverifiable from official sources.
- **325 vs 275** — official FLR-3A lists 325; client uses 275 (modern size). Client format controls; flag.
- **First-year April cumulative** — understated if pre-system receipts exist.
- **myexcise.net is a secondary host** — verbatim 2023-manual text; official manual PDF confirms the ruleset exists at Para 88 but the full form pages were read via the secondary host.

## 23. Client Confirmation Items

1. Fractional sale display (0.5 vs rounding) in size columns.
2. Litre-wise layout approval + "management report" label.
3. Corresponding-month row: keep blank / populate (define it) / drop.
4. Breakage row: populate via reason workflow, or keep blank.
5. Bitters column: needed?
6. Permit/non-permit category-driven reading — confirm with excise office.
7. April-cumulative first-year caveat acceptable.
8. excise_class mapping review for existing items (incl. mild-vs-fermented threshold).
9. Multi-TP display rule.
10. 325 vs 275 column.
11. FLR-6 register — in scope later or manual?

## 24. Exact Implementation Sequence

1. **Dataset builder** (`excise.js`): one function → items × movements with class/origin/size, reversal-pair exclusion, breakage separation, exempt handling. Fixes steps 1+6 together.
2. **Daily FL-3A correction**: class sections, per-class size sets, sale-in-source-column, TP, client header/footer.
3. **FL-3 period (chatai)**: register `getChatai`/`exportChataiPDF`; date-rows × class grid, running balances, Bulk-litres row (blank), TP.
4. **Monthly month-wise**: class-grouped brand×size totals.
5. **Litre-wise**: conversion + labelled management PDF.
6. **FLR-4**: register `getFLR4`/`exportFLR4PDF`; official rows populated, non-official rows per client policy.
7. **Breakage reason** (if confirmed): dropdown + excise separation.
8. **Operator data completion**: excise_class/origin review (manual, existing UI).

## 25. Production Deployment / Rollback Plan

- **Deployment:** additive code only — new/updated `excise.js` handlers, preload already exposes the APIs, UI wiring in `ExciseRegister.jsx`, optional reason dropdown. No migration → no DB risk. Ship as normal app update; existing backups cover rollback.
- **Rollback:** revert code; database untouched by design. Historical reports regenerate identically from the immutable movement ledger.
- **Safety invariants:** no writes to `stock_movements`/`bills`/`purchases` from report code; report queries read-only; breakage capture (if added) writes through the existing audited `recordMovement` path only.

---

## FINAL VERIFICATION TABLE

| Requirement | Client Decision | Official Rule/Form | HotelBarDost Data | Ready? | Confirmation? |
|---|---|---|---|---|---|
| Daily FL-3A brand-wise | Sale under source size | Rule 16A + FLR-3A (silent on pegs → client rule controls) | movements + items | **YELLOW** (needs sales-join fix + class grouping) | Fractional display |
| FL-3 period (chatai) | Date-range print | Rule 15(i) + FLR-3 (date-rows, Bulk litres official) | movements | **YELLOW** (handler missing) | Bulk-litres stays blank |
| Monthly month-wise | Wanted | — (supplementary) | movements | **YELLOW** | No |
| Monthly litre-wise | Simple option wanted | No official form → management report | movements × ml | **YELLOW** | Layout |
| FLR-4 matrix | Wanted | Rule 15(ii) + FLR-4 | movements + class/origin | **YELLOW** | Blank-row policy |
| FLR-4 April cumulative | — | Official row | computable | **GREEN** | First-year caveat |
| FLR-4 corresponding month | — | **Not official** | computable | **YELLOW** | Define or blank |
| Permit/non-permit rows | — | Official, category-driven per footnotes | `excise_class` | **YELLOW** | Reading confirm |
| Breakage/uttage | Simple, no new screen | **Not official** | none → `reason` col exists | **YELLOW** | Populate or blank |
| TP display | — | FLR-3A official col | `purchases.tp_number` | **GREEN** | Multi-TP rule |
| Zero-brand rows | — | implied (all brands in stock) | all `is_liquor` items | **GREEN** | No |
| Excise-exempt purchases | Implemented | no statutory category | `excise_exempt` | **GREEN** | FYI only |
| FLR-6 permit register | Not requested | Rule 15(iii)(b) — legal obligation | `customers.permit_*` exists | **RED** (not built) | Scope decision |
| Size matrix | Client grids | Official 9-size/750-180 sets differ | `bottle_size_ml` | **YELLOW** | 325 vs 275 |
| Classification data | — | required for grouping | `excise_class`/`origin` exist, completeness unknown | **YELLOW** | Operator review |

---

## AUDIT CLOSURE

- **SOURCE CODE MODIFIED:** NO · **DATABASE MODIFIED:** NO · **SCHEMA MODIFIED:** NO · **MIGRATIONS CREATED:** NO · **MIGRATIONS RUN:** NO · **PRODUCTION DATA MODIFIED:** NO · **TESTS MODIFIED:** NO · **UI MODIFIED:** NO
- **Official sources reviewed:** Maharashtra FL (Sale on Cash, Register of Sales, etc.) Rules 1969 (Rules 15, 16A verbatim + Forms FLR-3, 3A, 4, 5, 6 full layouts) via myexcise.net/book/52; Maharashtra Excise Manual Vol-I official PDF (Para 88, pp. 813+) via stateexcise.maharashtra.gov.in; Bombay FL Rules 1953 + FL-III licence page (official site); 2019 exemption order; 2021/2022 amendment rules; Foreign Liquor rules download list (official site).
- **Client PDFs reviewed:** brandwise.pdf, brandwise fermated.pdf, chatai from 1to 15.pdf, dipak monthly.pdf (25 rendered pages).
- **HotelBarDost files inspected:** `electron/ipc/excise.js`, `electron/ipc/purchases.js`, `electron/ipc/inventory.js`, `electron/ipc/bar.js`, `electron/preload.js`, `services/commercial/{PurchaseService,StockConsumptionService,ReversalService,BillingTransactionService}.js`, `services/stock/StockService.js`, `database/{schema.js,db.js,phase1_foundation_migrations.js,phase5_purchase_migrations.js,phase8_excise_exempt_migrations.js}`, `src/screens/{ExciseRegister,Purchases,BarStock}.jsx`, `src/components/purchases/PurchaseHeader.jsx`, `src/components/shared/Input.jsx`, `tests/` (23 files).
- **Unresolved questions:** corresponding-month meaning; FLR-4 permit-row reading (residual); mild-vs-fermented ABV threshold; 325-vs-275; fractional-sale display; first-year cumulative accuracy.
- **Client confirmations outstanding:** all items in §23.
- **Conflicts reported (not silently resolved):** official FLR-4 lacks corresponding-month/breakage/bitters/Rem (client additions → blank or confirm); official FLR-3A size set differs from client grid (client format controls); official FLR-3 has no TP column (client addition, kept).
