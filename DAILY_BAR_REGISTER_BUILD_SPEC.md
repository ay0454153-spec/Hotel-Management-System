# Daily Bar Register — End-to-End Build Spec (client-upgrade)

> Companion to `DAILY_REGISTER_PORT_PLAN.md` (audit + findings — read it first for
> live-DB results). This document is the **implementation blueprint**: exact DDL,
> function contracts, payload shapes, math, UI spec, tests, rollout.
> Audience: whoever builds it. Everything below is verified against this branch.

---

## 0. What it is (bar edition)

A digitized paper **day book for the bar**: one row per approved liquor SKU per
business date with **Opening | Received | Closing | Sold | Amount | Rate**,
grouped by real bar category (Whisky/Vodka/…/Beer). The counter clerk types a
physical count per SKU using bar grammar (`9+420` = 9 sealed + 420ml in the open
bottle; `2c+3` = cases); variance demands a reason; a manager can FIX the stock
to the count (idempotent, audited). Day lifecycle:
**draft → verified → closed → (stale / reopened)**. Any stock/movement change
after verify flips the day to `stale` via a dataset fingerprint.

**Quantities = physical truth.** Unlike the excise registers, this is an
internal ops book: NTP/exempt stock counts, NTP-sourced sales count — the shelf
doesn't care about pools. The Excise Register stays the statutory-filtered one.

## 1. Architecture

```
src/screens/DailyReport.jsx            (React, ~850 lines, in-file subcomponents)
   │  window.api.dailyRegister.*
electron/preload.js                    (api block + onChanged)
electron/ipc/dailyRegister.js          (14 channels, thin, afterWrite)
services/register/DailyRegisterService.js   (~950 lines, pure sql.js)
   ├─ exciseSvc.buildExciseDataset(db)  → classified movements per liquor item
   ├─ exciseSvc.closingAt(ds,item,date) → PHYSICAL closing (backward replay)
   ├─ private physical buckets/cumMl/wholeBottles (NOT the excise variants —
   │   they subtract exempt pools; this register is physical)
   └─ private bill-money join (bill_items + bills) → amount/rates
database/phase10_daily_register_migrations.js  (MIGRATIONS v90)
electron/utils/docExport.js            (previewHtml/savePdfWithDialog/saveBufferWithDialog)
electron/utils/events.js               (emitChanged)
xlsx@0.18.5                            (already a dep, used by excise.js)
```

## 2. Schema — `database/phase10_daily_register_migrations.js`

Mirror the `phase8` file shape: local `hasColumn`, `MIGRATIONS` export, comment
block. `db.js`: `const phase10Migrations = require('./phase10_daily_register_migrations').MIGRATIONS` + `...phase10Migrations` after `...phase8Migrations`.

```js
const MIGRATIONS = [{
  version: 90,   // > every live stamp (deepali 84, prince 78, sarovar 85)
  description: 'Daily bar register — catalogue, per-day verifications, day lifecycle',
  up: (db) => {
    db.run(`CREATE TABLE IF NOT EXISTS daily_register_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      inventory_item_id INTEGER NOT NULL UNIQUE REFERENCES inventory_items(id) ON DELETE CASCADE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      created_by INTEGER)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_dri_active ON daily_register_items(active, sort_order)`);
    db.run(`CREATE TABLE IF NOT EXISTS daily_stock_verifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_date TEXT NOT NULL,
      inventory_item_id INTEGER NOT NULL,
      system_closing REAL NOT NULL,
      physical_closing REAL NOT NULL,
      variance REAL NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      status TEXT CHECK(status IN ('draft','verified','corrected')) DEFAULT 'draft',
      correction_movement_id INTEGER REFERENCES stock_movements(id) ON DELETE SET NULL,
      verified_by INTEGER, verified_at TEXT,
      approved_by INTEGER, approved_at TEXT,
      idempotency_key TEXT,
      dataset_hash TEXT,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      updated_at TEXT,
      UNIQUE(business_date, inventory_item_id))`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_dsv_date ON daily_stock_verifications(business_date)`);
    db.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_dsv_idem ON daily_stock_verifications(idempotency_key) WHERE idempotency_key IS NOT NULL`);
    db.run(`CREATE TABLE IF NOT EXISTS daily_register_reports (
      business_date TEXT PRIMARY KEY,
      status TEXT CHECK(status IN ('draft','verified','closed','stale')) DEFAULT 'draft',
      dataset_hash TEXT,
      verified_by INTEGER, verified_at TEXT,
      closed_by INTEGER, closed_at TEXT,
      notes TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now','localtime')),
      updated_at TEXT)`);
  }
}];
```

One settings key (no migration): `daily_register_expected_count` — written by
`saveCatalog`, read by `getReport`/`getCatalog`.

## 3. `services/register/DailyRegisterService.js` — function contracts

File-local helpers (copy the proven pattern from `ExciseReportService`):

```js
all(db,sql,params)   // stmt.bind + while(stmt.step()) getAsObject + free
one(db,sql,params)   // stmt.step() ? getAsObject() : null   ← step() FIRST,
                     // getAsObject() without step returns {} (known bug class)
round3(n)
fnv1a(str)           // 32-bit FNV-1a → hex string
todayStr()           // local, never toISOString (UTC rolls back 05:30 IST)
VALID_DATE = /^\d{4}-\d{2}-\d{2}$/
```

**Physical math (private — do NOT reuse excise variants):**

```js
physicalBuckets(ds, item, date)   // over ds.byItem.get(item.id) filtered move_date===date:
  // kind 'receipt' → receipts += qty (ALL ins — exempt included);
  //   track received_tp (ref='purchase' non-exempt) / received_direct (rest)
  // kind 'sale'     → sales_raw += qty (FULL qty — exempt_out NOT subtracted)
  // kind 'breakage' → breakage += qty
  // kind 'other_out'→ other_out += qty
  // transfer/adjustment/opening_pour → counted in *_count fields only
cumSaleMlPhysical(ds, item, date) // same loop as excise cumSaleMl but WITHOUT
  // the (m.exempt_out||0) subtraction — a poured bottle is a sold bottle
  // regardless of which pool funded it. stock_zero_reset still resets to 0.
wholeBottles(v, pending)          // spec formula verbatim:
  // n>=0 → ceil(n-1e-9), min 1 when pending>0.0005; negatives stay negative
soldWhole(ds,item,date) = floor(cumMl(date)/size) − floor(cumMl(dayBefore)/size)
pending_fraction        = (cumMl(date) % size)/size
```

Per-row derived (bar adds):
`open_ml_est = round(pending_fraction × bottle_size_ml)`;
`sealed_only = (sales exist && no peg_size_ml on bill lines && pending_fraction===0)`;
`poured_ml = round(sales_raw × size)` when any pegged sale;
`received_cases = case_size ? `${floor(receipts/case)}c + ${receipts%case}` : ''`.

### 3.1 Catalogue

```js
sellablePredicate = "i.is_liquor=1 AND COALESCE(i.is_parent_brand,0)=0"
suggestCatalog(db) → {success, items:[{item_id,name,display_name,legal_name,category,
  bottle_size_ml,mrp,excise_class,current_stock,sealed_menu_rows,any_menu_rows,
  movement_count,in_catalogue,preselected}]}
  // sealed_menu_rows: menu_items WHERE inventory_item_id=item AND peg_size_ml IS NULL
  // preselected: sealed_menu_rows>0 OR any_menu_rows>0 OR current_stock<>0
  //              OR movement_count>0   (any_menu_rows added for Deepali, which
  //              has 0 sealed rows but full menu links)
getCatalog(db) → {success, configured:bool, count, expected_count, count_mismatch,
  items:[catalogue rows + issues[]]}
saveCatalog(db, {itemIds, expectedCount, userId}) → {success,count} | {success:false,errors[]}
  // tx: DELETE all + re-INSERT with sort_order = array position.
  // Reject (per-item error strings): id not found / not is_liquor /
  // is_parent_brand=1 / duplicate ids / empty list.
  // Writes settings daily_register_expected_count when expectedCount!=null.
```

### 3.2 `getReport(db, date)` — the core

```
1. date must match VALID_DATE → else {status:'error', error}
2. catalogue = active daily_register_items joined to inventory_items.
   empty → {status:'setup_required', suggested_count: sellableCount}
3. ds = buildExciseDataset(db)            // classified, reversal-pairs excluded
   BUT the physical columns ignore m.exempt/m.exempt_out entirely.
4. itemSet = catalogue ids; dsItems filtered to catalogue.
5. For each catalogue item (order = categoryRank, then sort_order, then name):
     opening  = wholeBottles(closingAt(ds,item,dayBefore), pendingYesterday)
     received = phys.receipts        (received_direct as subfield)
     closing  = wholeBottles(closingAt(ds,item,date), pending)
     closing_raw = closingAt(...)    (exact fraction)
     sold     = floor-diff rule      (sold_raw = exact)
     breakage, other_out, *_count    (warnings/detail)
     rates[]/rate_mode/amount/bill_count/unlinked_sales   (§3.3)
     verification = daily_stock_verifications row or null
     issues[]  (per-item catalogue health)
     bar fields: category, category_key, open_ml_est, sealed_only, poured_ml,
                 received_cases
6. totals = Σ opening/received/sold/closing + Σ amount
7. sections[] = rows grouped by category_key (CATEGORY_ORDER rank → alpha),
   each with subtotal {opening,received,sold,closing,amount}
8. warnings{}   (§3.4)
9. hash = fingerprint(ds movements ∩ catalogue items, current_stock per item)
   // rows sorted by item id then movement id; includes reversal-pair rows:
   // `${id}|${item}|${type}|${qty}|${refType}|${refId}|${billItem}|${isRev}|
   //  ${related}|${reason}|${moveDate}` + `|stock:${itemId}:${current_stock}`
10. report row = daily_register_reports[date]
    if status ∈ {verified,closed} && report.dataset_hash !== hash:
        UPDATE → status='stale' (persist so every window agrees)
11. verification_summary {total,entered,verified,corrected,pending,variance_count}
→ {status:'ok', date, items, sections, totals, warnings, report_status, stale,
   dataset_hash:hash, verification_summary, verified_by/at, closed_by/at,
   catalogue_count, expected_count, count_mismatch}
```

### 3.3 Money join + rates (new, private)

```sql
SELECT sm.bill_item_id, sm.inventory_item_id, sm.quantity, sm.move_date,
       bi.unit_price, bi.line_total, bi.quantity AS bi_qty, bi.peg_size_ml,
       b.id AS bill_id, b.bill_number, b.is_voided
FROM stock_movements sm
JOIN bill_items bi ON sm.bill_item_id = bi.id
LEFT JOIN bills b ON bi.bill_id = b.id
WHERE sm.movement_type='out' AND sm.bill_item_id IS NOT NULL
  AND sm.inventory_item_id IN (catalogue ids)
```
Plus per-`bill_item_id` total movement qty across ALL dates (midnight-split
denominator): `SELECT bill_item_id, SUM(quantity) t FROM stock_movements
WHERE bill_item_id IN (...) GROUP BY bill_item_id`.

Per movement: `qty_share = m.quantity`; `amount_share = bi.line_total ×
(m.quantity / denom)`; `units_share = bi.bi_qty × (m.quantity / denom)`;
`voided → excluded from amount/rates, counted in warnings.voided_bill_movements`
(physical sold still counts — stock really left).

Group day's shares by `unit_price|peg_size_ml||'bottle'` →
`rates[] = {rate, unit:'Xml'|'bottle', units, amount, lines}` →
`rate_mode = none|single|multiple`. `amount = Σ amount_share`,
`bill_count = distinct bill_id`s on that date for the item.
`kind='sale' && bill_item_id IS NULL` → `unlinked_sales += qty` (qty in
sold_raw, ₹ unknowable → warning, never fabricated).

### 3.4 Warnings object

```js
{ catalogue_issues:[{item_id,name,type:'missing_item'|'not_liquor'|'parent_shell'|'no_size'}],
  count_mismatch:{expected,actual}|null,
  unlinked_sales:[{item_id,name,qty_btl}],
  voided_bill_movements:int,
  opening_mismatches:[{item_id,name,computed_opening,last_physical_closing,verified_date}],
  adjustments_on_day:int, other_outs:[{item_id,name,qty,reason}],
  excluded_movements:int,          // reversal-pair rows seen on the date
  opening_pour_unsupported:true,   // always on this schema (CHECK rejects it)
  uncounted:int }
```

`opening_mismatches`: for each item, last verified/corrected
`physical_closing` on any prior `business_date` vs today's computed `opening`
(diff > 0.0005).

### 3.5 Writes

```js
savePhysical(db, {date, itemId, physical, reason, userId})
  // guards: VALID_DATE, item in active catalogue, Number.isFinite, physical>=0
  // system = closingAt(ds,item,date) (raw fraction); variance = physical-system
  // status = |variance|<0.0005 ? 'verified' : 'draft';
  //          if existing.status==='corrected' && same physical → keep 'corrected'
  // upsert on UNIQUE(date,item): UPDATE system/physical/variance/reason/status/
  //   dataset_hash(current)/verified_by+verified_at when auto-verified/updated_at
  //   else INSERT. → {success, system_closing, physical_closing, variance, status}

applyCorrection(db, {date, itemId, idempotencyKey, userId})
  // guards: day status !== 'closed' (reopen first); verification row exists;
  //         |variance|>=ε; reason non-empty; idempotencyKey non-empty
  // idempotency: SELECT by key → exists? return {already_applied:true, movement_id}
  // BEGIN IMMEDIATE:
  //   counter = item.counter_stock; newCounter = MIN(counter, physical);
  //   store   = MAX(0, physical - newCounter)
  //   UPDATE inventory_items SET current_stock=physical, counter_stock=newCounter,
  //     store_stock=store, updated_at=localtime WHERE id=itemId
  //   INSERT stock_movements (itemId,'adjustment',physical,'daily_register',
  //     reference_id=verification.id, reason='daily_register_correction',
  //     notes='Physical count <v> (sys <s>) — <reason>', created_by=userId)
  //   UPDATE verification: status='corrected', correction_movement_id,
  //     approved_by=userId, approved_at, idempotency_key
  // COMMIT → {success, movement_id, new_total:physical, variance}
  // (deviation from wine spec: counter can't exceed physical — clamped, noted)

setDayStatus(db, {date, action, userId})   // verifyDay|closeDay|reopenDay
  // verifyDay: status ∈ {draft,stale,missing}; recompute fingerprint LIVE via
  //   the same getReport path (never trust client hash); refuse when
  //   catalogue_issues non-empty → {success:false,error}
  //   else: upsert report row status='verified', dataset_hash=hash,
  //         verified_by/at; AND flip draft verifications with |variance|<ε
  //         → 'verified'.
  // closeDay: only from 'verified' → status='closed', closed_by/at.
  // reopenDay: only from 'closed' AND users.role(userId)==='owner' (checked
  //   server-side) → status='stale', clear nothing else (must re-verify).

getHistory(db, date) → {success, verifications:[+user names via LEFT JOIN users],
                        report:reportRow}
getDates(db) → {success, dates[]}  // UNION: DISTINCT move_date over catalogue
                                   // items + dsv.business_date + drr.business_date
                                   // ORDER DESC LIMIT 120
```

### 3.6 `buildRegisterPdfHtml(meta, report, date)`

A4 **portrait**, Times-Roman, bordered register look:
- Licence header box (restaurant_name / licenceType-licenceNumber / address,district) via `getExciseMeta`.
- Title `DAILY STOCK & SALES REGISTER` + `dd MMM yyyy` + status line (`DRAFT/VERIFIED/CLOSED/STALE` + who/when).
- Grid per **category section**: section header row `WHISKY` + item rows
  `# | Item | Size | Opening | Received | Closing | Sold | Amount ₹ | Rate ₹ | Physical | Variance`, per-section subtotal row; grand total row.
- **Blank-not-zero** cells (paper convention). Rate cell: single `₹200` or `multiple` or `—`.
- Physical col shows entered `9.56` (verbatim); Variance `+0`/`−0.2`/`—`.
- Data-quality notes box (unlinked sales, voided-bill count, opening mismatches, `opening_pour` note).
- N.B. line: *"Quantities are physical stock by movement date (pour at 23:58 counts on that date even if billed later). Sales amount is billed value allocated by movement-date share."*
- 3 signature lines: **Stock Keeper / Manager / Licensee** + footer.

XLSX (`xlsx` aoa in IPC layer): same columns + `Category` + `Status` + totals row; filename `daily-register-<date>.xlsx`.

## 4. IPC — `electron/ipc/dailyRegister.js`

```js
registerDailyRegisterHandlers()   // main.js: require + call in handler block
afterWrite(stockCommit=false) { stockCommit ? flushDbNow() : saveDb();
  exciseSvc.invalidateStockPools();
  emitChanged('daily-register-changed');
  if (stockCommit) emitChanged('service-changed'); }   // BarStock refreshes
```

| Channel | Logic |
|---|---|
| `dailyRegister:getReport(date)` | VALID_DATE → `svc.getReport` (catch → `{status:'error',error}`) |
| `dailyRegister:getDates()` | svc |
| `dailyRegister:getCatalog()` | svc |
| `dailyRegister:suggestCatalog()` | svc |
| `dailyRegister:saveCatalog({itemIds,expectedCount,userId})` | svc → afterWrite() |
| `dailyRegister:getHistory(date)` | VALID_DATE → svc |
| `dailyRegister:savePhysical(p)` | arg guard → svc → afterWrite() |
| `dailyRegister:applyCorrection(p)` | arg guard → svc → afterWrite(stockCommit) |
| `dailyRegister:verifyDay({date,userId})` | svc → afterWrite() |
| `dailyRegister:closeDay({date,userId})` | svc → afterWrite() |
| `dailyRegister:reopenDay({date,userId})` | svc (server-side owner check inside) → afterWrite() |
| `dailyRegister:print(date)` | `previewHtml(buildRegisterPdfHtml(...), {landscape:false, title})` |
| `dailyRegister:exportPDF(date)` | `savePdfWithDialog(win, html, {defaultName:'daily-register-<d>.pdf'})` |
| `dailyRegister:exportXlsx(date)` | aoa → `XLSX.write` → `saveBufferWithDialog` |

Preload (next to `excise` block): same-name methods +
`onChanged: cb → ipcRenderer.on('daily-register-changed', ()=>cb())` (returns unsubscriber).

No edition gate, no ops registry — role control is renderer `RoleGuard` +
`reopenDay`'s server-side `users.role==='owner'` re-check (defense-in-depth,
~5 lines, no session infra needed).

## 5. UI — `src/screens/DailyReport.jsx`

**Route**: `src/App.jsx` → `path="daily-report"` `guarded(['owner','manager'])`.
**Entry**: `BarStock.jsx` toolbar (~L1370, right after `<ExportMenu>`):
emerald `BookOpenCheck` **"Daily Register"** → `navigate('/daily-report')`.

**States**: `setup_required` → `SetupIntro` card (suggested count + "Configure
register" CTA → `CatalogueSetup`) · `ok` → grid · `error` → red banner · loading spinner.

**TopBar**: `Daily Bar Register` · `{N} approved products · {STATUS}` (+`· data changed` when stale) · back → `/bar-stock`.

**Date strip**: `◀` `input[type=date max=today]` `▶` (can't pass today) ·
"Recent days…" select (`getDates`) · Refresh.

**5 cards**: Opening | Received | Sold (whole) | Closing (sub: exact fraction) | Sales ₹ (sub "movement-date billed value").

**Action strip**: status pill (draft gray / verified blue / closed emerald /
stale red) · progress `v+c / entered` + `N pending` · "first uncounted" chip ·
catalogue-mismatch amber chip · right: Catalogue | Verify day (draft|stale) |
Close day (verified, ConfirmDialog) | Reopen (closed+owner, ConfirmDialog danger)
| Print | PDF | Excel.

**Warnings banner** (amber, only non-empty): humanized issues, unlinked sales
(`X btl sold with no bill line — amount excluded`), opening mismatches, voided
count, opening_pour note.

**Filters**: search (name+legal) · category select · segmented
`All | Moved today | Discrepancies | Needs count` · `Open bottles` chip ·
`shown/total` right note.

**Table**: sticky head + sticky total foot; **collapsible category header rows**
(name · count · section sold/amount). Columns per spec + bar rendering:
- Item: bold name, sub `750ml · Whisky · MRP ₹1600` (+excise badge)
- Sold: whole bottles, sub `≈ 14 pegs` / `720 ml poured` when pegged
- Received: sub `1c + 2` when case_size
- Closing: `CountCell`; `open ~Xml` amber chip on pending_fraction rows
- Rate: `₹200`, or chips `60ml ₹200 ×9`, `—`
- Variance: `—`/green `0`/red `±n` + FIX chip (draft-variance)

**CountCell** (the signature interaction — spec verbatim + bar grammar):
- Empty shows system **split**: `sys 23.5 → 23 btl + 375ml` (+ `(ctr 3.5)` hint)
- Grammar: `9` `9+420` `2c` `2c+3` `2c+3+400` (`c`=`case_size||conversion_qty`,
  ml must be < bottle size) → `joinBottleStock`-equivalent → fraction stored
- Enter empty→fill system; Enter→save (zero-variance instant+verified; nonzero
  →ReasonModal); ↑↓ row nav; Esc revert; tones red/emerald/locked-gray; auto-
  advance to next uncounted; ✓ on corrected; spinner while saving
- **Sealed-only rows**: integer input only, ml grammar hidden

**ReasonModal**: 7 presets (Breakage / Spillage-ullage / Theft-missing /
Received-not-entered / Earlier count error / Extra stock found / Other) +
note (required for Other); Save gated.

**FIX**: ConfirmDialog → `applyCorrection` w/ `crypto.randomUUID()`; toast on
`already_applied`.

**Refresh**: `dailyRegister.onChanged` → debounced reload (~300 ms) — covers
counting on a second window.

**i18n** (`translations.js`, en+mr, `dailyregister.*`): title, backToBarStock,
opening, received, closing, sold, salesAmount, draft, verified, closed, stale,
verifyDay, closeDay, reopen, catalogue, search, all, movedToday, discrepancies,
needsCount, openBottles, firstUncounted, setupTitle/Desc/Cta, reasons (7),
warnings block, print, pdf, excel, countMismatch, noProducts.

## 6. Edge cases & rules

- Empty/dry day: zeros everywhere, opening=closing, still verifiable.
- `bottle_size_ml` NULL/0 → sizeMl=1 + `no_size` issue.
- physical<0 → reject server-side; parse failure → red cell, no save.
- physical < counter_stock on FIX → counter clamped to physical (deviation, documented).
- Re-save same value on `corrected` → stays `corrected`.
- Correction on `closed` day → refused (owner must reopen → stale → fix → re-verify → re-close).
- Last-write-wins per (date,item) across windows; other window refreshes via event.
- All timestamps `datetime('now','localtime')`; all stmt reads `step()` before `getAsObject()`; never bind `undefined` (sql.js throws).
- Register math unaffected by `hide_non_tp` (physical truth — owner's book).

## 7. Test matrix — `tests/daily-register.test.js`

`getSql` + `SCHEMA` + `runMigrations(db)` in-memory (proven pattern).

| # | Case |
|---|---|
|1| migration v90 creates 3 tables idempotently (re-run safe) |
|2| saveCatalog rejects: dupes / non-liquor / parent shell / missing id / empty |
|3| saveCatalog persists expected_count + sort_order |
|4| getReport empty catalogue → `setup_required` + suggested_count |
|5| day buckets: in/out classify; transfer/adjustment excluded from columns |
|6| reversal pair excluded everywhere but counted in fingerprint |
|7| closingAt backward replay: opening = yesterday closing |
|8| whole-bottle sold: 2×30ml+2×60ml on 750 → 0 sold today, pending .24; +630ml → 1 sold |
|9| **physical sold counts NTP-sourced sale** (exempt_out ignored here) — the bar-physical rule |
|10| midnight split: one bill_item w/ movements 23:58+00:02 → amounts allocated, never duplicated, sum=line_total |
|11| unlinked sale (no bill_item_id): sold_raw counts, amount 0, warning emitted |
|12| voided-bill movement: sold counts, amount excluded, warning |
|13| savePhysical zero-variance → 'verified'; nonzero → 'draft' + reason kept |
|14| applyCorrection idempotent: same key twice → `already_applied`, one movement |
|15| correction clamps counter>physical; store gets remainder |
|16| verifyDay: refuses on catalogue issue; stamps server hash; auto-verifies ε-drafts |
|17| stale: verify → write extra movement → getReport → report_status='stale' persisted |
|18| reopenDay: closed→stale owner-only; non-owner refused server-side |
|19| closeDay only from verified |
|20| category sections ordered by CATEGORY_ORDER then alpha w/ subtotals |
|21| sealed_only flag: beer SKU (sealed sales, no pending) vs whisky (pegged) |
|22| count grammar parse: `9`,`9+420`,`2c`,`2c+3`,`2c+3+400`, rejects `abc`,`9+800` on 750 |
|23| fingerprint changes on reason edit / relink / absolute stock set |
|24| getDates union ≤120 desc |
|25| print HTML: contains licence header, section rows, 3 signature lines, blanks for zeros |

## 8. Build order & verification

1. **P0** phase10 + db.js spread → run `runMigrations` on copies of all 3 client DBs.
2. **P1** service + `tests/daily-register.test.js` green.
3. **P2** ipc + preload + main (`node --check` all four).
4. **P3** screen + route + button + translations.
5. **P4** `npm run test`, `npm run build`, live click-through on **deepali**
   (expect ~15 legit unlinked-sale warnings, "no sealed row" badges in
   CatalogueSetup — real data, not bugs).

## 9. Rollout

- v90 applies to each client DB on its next app launch (`runMigrations` auto).
- No `schema.js` edit, no seed-file change (house rule — new installs get the
  tables via migrations after SCHEMA).
- Feature flag-free; nothing visible until Catalogue is configured (`setup_required`
  state). Rollback = ignore the tables (additive only).
- First-run for client: Catalogue → set expected_count = their real daily count
  (~60–80) → count → verify → close.
