# Daily Stock & Sales Register — Port Plan (BAR edition, client-upgrade branch)

> Source spec: the Wine-edition feature doc (DailyReport + DailyRegisterService + v93).
> Target: this repo (`hotelbardost-app`, branch `client-upgrade`) — **bar & restaurant
> clients** (Deepali / Prince / Sarovar). The wine spec is the mechanism blueprint;
> this plan re-tunes every SKU-scale / category / peg / counting detail for a bar.
> Status: **audit done + bar-optimized plan — no code yet.**

---

## 1. Verdict

**Port is clean — every hard prerequisite already exists.** The shared engine the
feature is built on (`ExciseReportService.buildExciseDataset` + `closingAt` +
`dayBefore` + `getExciseMeta` + `invalidateStockPools` + `escapeHtml`/`fmtDate`) is
exported verbatim. The movement ledger has every required column
(`bill_item_id` included — added by phase1 migration). What does NOT exist here:
the edition gate, the ops-registry role layer, and `getSaleLinePools` (that was the
sarovar branch's VAT work). All three have a straightforward adaptation below.

## 2. Repo audit — prerequisite matrix

| Spec needs | This repo has | Notes |
|---|---|---|
| Append-only `stock_movements` w/ type/ref/reversal/created_at | ✅ full set | `is_reversal`, `related_movement_id`, `reversal_group_id`, `reason`, `reference_type`, `bill_item_id`, `order_item_id` all present |
| `inventory_items` current/store/counter | ✅ | two-bin model identical — correction logic ports verbatim |
| `inventory_items` is_liquor / is_parent_brand / display_name / bottle_size_ml / mrp / excise_class / category / case_size | ✅ all | `is_parent_brand` since v50 — catalogue predicate excludes shells; `case_size` powers cases-grammar counts |
| `bills` + `bill_items` w/ unit_price/line_total/peg_size_ml/is_voided | ✅ | `bill_items` from phase1: `unit_price,line_total,peg_size_ml,quantity,bill_id`. **`bills` has NO `total`/`status` cols** — use `grand_total`, `paid_at`, `is_voided` (via `bill_items.bill_id → bills.id`) |
| `menu_items` sealed-row predicate (`inventory_item_id`, `peg_size_ml NULL`) | ✅ | — |
| Movement-replay engine (classify in/out/transfer/adjust/opening_pour, reversal-pair exclusion, exempt pool) | ✅ `buildExciseDataset` | reuse as-is — **do not modify** (feeds 5 excise reports + archive) |
| `closingAt` backward replay, `dayBefore`, `getExciseMeta`, `sectionList`/`SECTION_DEFS` | ✅ exported | `sectionList` already yields register-order sections incl. custom classes — reused for category grouping |
| `wholeBottles` (ceil w/ pending floor) | ⚠️ exists but is a **closure inside `bucketsForRange`** — not exported | replicate ~5 lines privately in new service; keeps shared engine untouched |
| `cumSaleMl` | ⚠️ module-level but **not exported** | same — replicate privately (~10 lines) or add to exports; private copy preferred |
| `getSaleLinePools` (bill-line TP attribution) | ❌ **not on this branch** | not needed — Amount/Rate uses a new supplementary bill-money join keyed on `sm.bill_item_id` (see §5) |
| Ops-registry role gate (`deniedFor`, `operations.js`) | ❌ **not on this branch** | LAN-branch model. This branch: renderer `RoleGuard` only; write handlers take a `userId` arg (e.g. `inventory:setPoolPriority(_, itemId, mode, userId)`). Port follows that convention + one tiny server-side role check for `reopenDay` |
| Edition gate (`wineGate`) | ❌ no editions here | **drop entirely** — every client gets the feature; `is_liquor=1 AND NOT is_parent_brand` predicates keep it liquor-scoped |
| `saveDb` / `flushDbNow` / `emitChanged` / `service-changed` | ✅ | stock commits use `flushDbNow()` (kot/bar/billing convention); screens subscribe `service.onChanged` |
| Print preview / PDF save / xlsx save | ✅ `previewHtml`, `savePdfWithDialog`, `saveBufferWithDialog`, `xlsx@0.18.5` | identical plumbing to excise reports |
| Bottle+open-ml count grammar | ✅ `BottleStockInput` + `splitBottleStock`/`joinBottleStock` + `"4+350"`/`"2c+3"` grammar precedent (OpeningStockImport) | **bar upgrade** — CountCell accepts `9+420` and `2c+3` (§4.4) |
| UI: TopBar/Button/Modal/ConfirmDialog/Toast/useT/useAuthStore | ✅ | `useAuthStore().user.id` = actor for verified_by/approved_by/closed_by |
| Tests: in-memory SCHEMA + runMigrations + vitest | ✅ `tests/db-helpers.js` | port pattern proven by expenses/bill-numbering tests |

## 3. Live-DB audit (`scripts/_audit_dailyreg_prereq.js`, read-only)

| | hotel-deepali | prince | sarovar |
|---|---|---|---|
| schema_version MAX | **84** | 78 | **85** |
| movement CHECK incl. `opening_pour` | ❌ | ❌ | ❌ |
| `daily_register_*` tables | absent | absent | absent |
| liquor SKUs (sellable, non-shell) | 364 | 106 | 320 |
| sealed menu rows on sellables | **0** ⚠️ | 106 | 320 |
| bill-sale movements linked to bill_items | 195/210 (**92.9%**) | 48/48 | 19/19 |
| movement date span | Jul 4 → Oct 30 | Sep 28 → Oct 28 | Oct 26 → Oct 28 |
| users | owner×1 | owner×1 | owner×1 |

**Consequences:**

1. **Migration must be numbered > 85.** Recommend **v90** — same reasoning as v80
   (divergent lineage headroom; `CREATE TABLE IF NOT EXISTS` + no seeds = fully
   idempotent). File: `database/phase10_daily_register_migrations.js`, spread into
   `MIGRATIONS` after `...phase8Migrations` in `db.js` (~line 930). **No schema.js
   edit** — house rule (initDb always runs runMigrations after SCHEMA; SCHEMA-only
   test DBs exercise the migration too).
2. **`opening_pour` is unwritable on every DB** (CHECK = 5 types only) and
   `seedOpeningPour` already swallows the failure best-effort. Port decision:
   keep the `opening_pour` classification defensively (zero cost), but the service
   **never writes** `opening_pour` and always reports
   `warnings.opening_pour_unsupported: true` — exactly the spec's own caveat path.
   A CHECK-widening table rebuild (`writable_schema`, v65-style) is an optional
   follow-up, **not** part of this port.
3. **364/320 SKUs** → counting ergonomics is THE bar problem (§4.5).
   Expected-count + catalogue subsetting keeps daily work to the ~60-80 brands
   actually counted.
4. **Deepali has 0 sealed menu rows** — its menu links differ (pegs/tiers).
   Catalogue "sellable" badge will show *no sealed row* for every SKU there;
   pre-tick heuristic still works (nonzero stock / movement history — deepali has
   both). Cosmetic only. Optional: badge falls back to "has any linked menu row".
5. **15 unlinked sale movements on deepali** (7.1%) — will surface as
   `unlinked_sales` warnings. That's the warning working as designed.

## 4. Bar-edition optimizations (the changes this client asked for)

### 4.0 Spec adaptations kept (mechanics)

| Spec (wine edition) | This port |
|---|---|
| `wineGate()` + edition-blocked screen state | **Delete.** Feature always on; liquor-only via catalogue predicates |
| `deniedFor(channel)` + ops registry (`reopenDay` OWNER-only) | Renderer `RoleGuard(['owner','manager'])` on route + button; `userId` passed as explicit arg on writes (existing convention); `reopenDay` re-checks `users.role='owner'` server-side (~5 lines) |
| `reference_type='daily_register'` correction movement | Same — plus `reason='daily_register_correction'`; `emitChanged('service-changed')` after correction so BarStock refreshes |
| `daily-register-changed` event | New channel + `dailyRegister.onChanged` in preload; also emit `service-changed` on stock-affecting writes |
| `afterWrite`: saveDb + invalidate pools | `flushDbNow()` for `applyCorrection` (stock commit convention); `saveDb()` for the rest; `exciseSvc.invalidateStockPools()` always |
| Amount/rate grouping from bill lines | New private query: `stock_movements sm JOIN bill_items bi ON sm.bill_item_id=bi.id LEFT JOIN bills b ON bi.bill_id=b.id` → `bi.unit_price, bi.line_total, bi.quantity, bi.peg_size_ml, b.is_voided, b.id`, restricted to catalogue items' `out`/bill movements. Midnight-split denominator = total movement qty per `bill_item_id` across all dates |
| A4 portrait licence header | Same `pdfHeaderBlock`-style header via `getExciseMeta` (settings-driven, client-agnostic) |
| `daily_register_expected_count` setting | Same (settings KV, no migration needed) |
| `getHistory` IPC, unused by screen | Keep (cheap) — future audit drawer |
| Tests `tests/daily-register.test.js` | Same file — `getSql`/`SCHEMA`/`runMigrations` in-memory |

### 4.1 Category-first register, not excise-section-first

Bar staff think **Whisky / Vodka / Rum / Gin / Brandy / Wine / Strong Beer /
Mild Beer / Breezer** — not FL sections. Register groups rows by
`inventory_items.category` with a preferred order then alpha:

```js
const CATEGORY_ORDER = ['whisky','scotch','vodka','rum','gin','brandy',
  'wine','strong beer','mild beer','breezer','liqueur','beer'];
// rank = index(lowercased) else alpha — unknown cats never break ordering
```

- **Screen**: collapsible section header per category (name + count + section
  sold/amount subtotal). `excise_class`/`origin` stays as a small badge in the
  item meta line; the printed register keeps the licence header, so excise
  framing is preserved where it's legally read.
- **Print/PDF**: category section header rows + per-category subtotal rows
  (mirrors the client's handwritten register running brand-wise by category),
  grand totals at foot. Same A4 portrait Times-Roman bordered style.

### 4.2 Size-aware rows (180/375/750 spirits, 330/500/650 beer)

Each SKU row carries `bottle_size_ml` in the meta sub-line
(`750ml · Whisky · MRP ₹1600`) — spec already does; keep. Each size is its own
SKU row (register-faithful, no extra work).

### 4.3 Peg-pour awareness (the real bar difference)

Spirits sell **by the peg**; beer sells sealed. From `rates[]` + sales data
already computed:

- **Sold cell**: whole bottles big; sub-line `≈ 14 pegs` when `sold_raw` is
  fractional, or `720 ml poured` for the partially-poured bottle.
- **Rate cell**: spec's `rates[]` already groups `unit_price|peg_size_ml` —
  render `60ml ₹200 ×9` chips in the cell sub-line instead of the bare
  "Multiple" label where space allows.
- **Open-bottle indicator**: `pending_fraction>0` → amber `open ~Xml` chip
  (system estimate of the bottle on the pour shelf).
- **Sealed-only rows** (beer/mixers — no `peg_size_ml` sales and
  `pending_fraction=0`): count cell is integer-only, pour sub-lines hidden.
  Cuts dead UI on ~40% of rows.

### 4.4 CountCell — bar counting grammar (biggest UX delta from wine spec)

Wine spec: single numeric box. Bar reality: **"9 sealed + ~420ml in the open
bottle"** or **"2 cases + 3 loose"** in godown. Reuse `BottleStockInput`
grammar (`splitBottleStock`/`joinBottleStock` + OpeningStockImport's `4+350`
precedent):

- Input accepts `9`, `9+420` (btl + open-bottle ml), `2c`, `2c+3`, `2c+3+400`
  (`c` = `case_size||conversion_qty` — same grammar as OpeningStockImport).
- Placeholder shows system expectation **split**: `sys 23.5 → 23 btl + 375ml`
  plus `(ctr 3.5)` counter hint.
- `Enter` on empty → fills system; `Enter` again → save. Nonzero variance →
  ReasonModal. `↑↓`/`Esc`/auto-advance unchanged.
- Physical stored verbatim as fraction (`joinBottleStock`) — spec data model
  unchanged; only entry/display grammar is new.
- **Verification win**: system knows the open bottle's poured ml
  (`pending_fraction × size`) → expected open-ml in the placeholder is a
  *computed* value the operator can check against the pour shelf.

### 4.5 Counting ergonomics at 300+ SKUs

- Fourth filter: **Needs count** (uncounted + unverified) — default during
  counting sessions.
- **Open bottles only** chip (`pending_fraction>0`) — the ml-accurate checks.
- **"first uncounted"** jump + auto-advance handles the rest; full-bottle rows
  are Enter-Enter-fast anyway.
- `expected_count` set to the client's real daily count (~70) keeps the grid
  honest; catalogue pre-tick already favors active items.

### 4.6 Received column — cases sub-line

Receipts arrive as TPs/cases: `Received 14` shows sub `1c + 2` when
`case_size` set — matches how staff read the TP. Display only.

### 4.7 Bar labels

Screen title **"Daily Bar Register"** (i18n), subtitle "stock & sales day
book — counted bottles, peg sales, day close". Print doc title stays
"DAILY STOCK & SALES REGISTER" — printed artifact is outward-facing, screen
label is operator-facing.

## 5. New/changed files

| # | File | Action |
|---|---|---|
| 1 | `database/phase10_daily_register_migrations.js` | **NEW** — `MIGRATIONS=[{version:90}]`: 3 tables (`daily_register_items`, `daily_stock_verifications`, `daily_register_reports`) + 3 indexes, all `IF NOT EXISTS` |
| 2 | `database/db.js` | `+1 line` require + `...phase10Migrations` after phase8 |
| 3 | `services/register/DailyRegisterService.js` | **NEW** (~950 lines) — spec core verbatim: catalogue CRUD, `getReport` (day matrix + totals + warnings + FNV-1a fingerprint + lazy stale), `savePhysical`, `applyCorrection` (idempotent absolute stock set in txn), `verifyDay`/`closeDay`/`reopenDay`, `getHistory`, `getDates`, `buildRegisterPdfHtml`. **Bar adds**: `category`+`category_key` + `sections[]` w/ subtotals per row-set, `poured_ml`, `open_ml_est` (pending×size), `sealed_only` flag, `received_cases` display field. Imports excise exports; private `wholeBottles`/`cumSaleMl`/`fnv1a`; new bill-money join `sm JOIN bill_items bi ON bill_item_id LEFT JOIN bills b` |
| 4 | `electron/ipc/dailyRegister.js` | **NEW** — `registerDailyRegisterHandlers()`: 14 channels; `VALID_DATE` regex on every dated call; owner re-check on `reopenDay`; `afterWrite()`; print/PDF/XLSX via `docExport` + `xlsx` |
| 5 | `electron/preload.js` | `dailyRegister` api block next to `excise` + `onChanged` ('daily-register-changed') |
| 6 | `electron/main.js` | require + `registerDailyRegisterHandlers()` inside the handler block (~line 505) |
| 7 | `src/screens/DailyReport.jsx` | **NEW** (~850 lines) — spec port + bar layer: collapsible category sections, Needs-count/Open-bottles filter chips, BottleStockInput-grammar CountCell, sealed-only int cells, `open ~Xml` chips, rate-breakdown chips, cases sub-lines. Components: TopBar/Button/Modal/ConfirmDialog/useToast/useT/useAuthStore; drop edition state |
| 8 | `src/screens/BarStock.jsx` | green **"Daily Register"** button in the toolbar row (~line 1370, after `ExportMenu`), `BookOpenCheck` icon → `navigate('/daily-report')` |
| 9 | `src/App.jsx` | `Route path="daily-report"` → `guarded(['owner','manager'], <DailyReport />)` |
| 10 | `src/translations.js` | `dailyregister.*` keys, en + mr |
| 11 | `tests/daily-register.test.js` | **NEW** — spec suite (catalogue validation, whole-bottle math, midnight-split allocation, verify→correct idempotency, stale-on-change) + bar cases: category ordering, sealed-only detection, `9+420`/`2c+3` parse, open-ml estimate vs pending_fraction |

## 6. IPC contract (adapted)

`window.api.dailyRegister.*` — arg order keeps spec shapes, `userId` appended where
the spec used session actors:

```
getReport(date) · getDates() · getCatalog() · suggestCatalog()
saveCatalog({itemIds, expectedCount}) · getHistory(date)
savePhysical({date, itemId, physical, reason, userId})
applyCorrection({date, itemId, idempotencyKey, userId})
verifyDay({date, userId}) · closeDay({date, userId}) · reopenDay({date, userId})
print(date) · exportPDF(date) · exportXlsx(date) · onChanged(cb)
```

Every handler: validate args → `try { svc.* } catch → {success:false,error}` →
`afterWrite()` on writes. No silent-empty success on error (spec rule).

## 7. Build order

1. **P0 schema** — phase10 file + db.js spread; verify `runMigrations` applies v90
   cleanly on copies of all 3 client DBs.
2. **P1 service** — `DailyRegisterService.js` + unit tests green (catalogue, math,
   fingerprint, lifecycle, idempotent correction).
3. **P2 IPC+preload+main** — channels, afterWrite, print/PDF/XLSX plumbing.
4. **P3 screen + route + BarStock button + translations.**
5. **P4 verify** — `node --check` all backend files; `npm run test`; `npm run
   build`; live click-through on the deepali client (richest data; expect the 15
   unlinked-sale warnings to show — that's correct behavior).

## 8. Port-fidelity checklist (against spec §6–§10)

- CountCell: Enter-fill/Enter-save, ↑↓ nav, Esc revert, auto-advance, tones, first-uncounted focus, ✓ corrected **+ `N+ml`/`Nc+N+ml` grammar, system-split placeholder, sealed-only int mode**.
- ReasonModal: 7 presets + note-for-Other.
- FIX → idempotent correction (`crypto.randomUUID`, `already_applied`).
- `savePhysical` ε-verify / `verifyDay` server-hash / `closeDay` / owner `reopenDay`→stale / lazy stale persist.
- Print: A4 portrait Times bordered, blank-not-zero, N.B. attribution, 3 signatures **+ category section rows + per-category subtotals**.
- XLSX mirrors columns + Status **+ category column**.
- Footer legend + `dataset_hash`.
- Bar adds: `≈ N pegs`/`Xml poured` sold sub-lines, `open ~Xml` chips, `1c+2` received sub-lines, category grouping end-to-end.

## 9. Caveats carried over / new

- `opening_pour_unsupported: true` always (see §3.2) — open-ml estimates come from the sale-ml ledger only; matches spec's own documented limitation.
- Deepali: "no sealed row" badges everywhere (§3.4) + ~15 unlinked-sale warnings (§3.5) — real data, not bugs.
- Physical counts stored verbatim fractions; display uses whole-bottle convention.
- Corrections write absolute `adjustment` movements, `reason='daily_register_correction'` — pool-neutral in excise replay (same as stock-set edits).
- `getHistory` ships without UI consumer (same as spec).
- Category grouping is display-layer only — zero effect on register math.
- Known repo-side latent gap (not this port): `seedOpeningPour` can never succeed under the current CHECK — silent no-op by design; CHECK rebuild would be a separate fix.

## 10. Explicitly out of scope

- Editions/`wineGate`, LAN ops-registry wiring (branch doesn't have it).
- `opening_pour` CHECK widening (optional follow-up).
- Sidebar/Reports-Centre entry points — spec-faithful single entry via BarStock.
- Kitchen/non-liquor items in the register (spec is liquor-scoped; catalogue is the extension point if ever wanted).
- Peg-level excise/SCM reporting inside this register — those stay in the existing Excise Register feature; the two registers serve different readers (daily ops book vs statutory books).
