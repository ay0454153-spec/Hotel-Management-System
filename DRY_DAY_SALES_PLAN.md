# Private Register ("Dry Day Sales") — Audit + Plan

Branch: `client-upgrade` only. Status: **PLAN — no code written.**

Internal name everywhere in code/DB: **alt ledger** (`ledger = 1`). The words
"dry", "private", "hidden" never appear in column names, setting keys, IPC
channels, or UI strings.

---

## 1. Decisions locked (owner, 2026-10-03)

| Topic | Decision |
|---|---|
| Branch | `client-upgrade` only (migration 44) |
| Bill numbering | **Parallel series, distinct prefix** — own `bill_sequences` row, main series never gaps |
| Khata | **Allowed** on alt bills; segregated — hidden with everything else when OFF |
| Indicator while ON | **Tiny dot** on POS header, nothing else |
| Excise | **Always excluded** — ON or OFF, FL-3A/FL-4/SCM never see alt sales |
| Persistence | **Persists** across restarts until toggled OFF (settings row, same as `hide_non_tp`) |
| Entry point | **Existing** About → version ×7 → owner PIN → "Advanced" panel (already live on this branch) — add one row, no new door |
| Where alt bills are made | **4 dedicated tables**, visible only when ON |
| What those tables sell | **Liquor only** — no food items on the menu browser for those tables |

### Interpretation to confirm
"Add 4 tables for it only" is read as: **alt-ness is a property of the table,
not a global mode.** When ON, the 4 alt tables appear alongside normal tables;
bills on normal tables stay normal, bills on the 4 alt tables go to the alt
ledger. The toggle only controls *visibility* (tables + history), not which
ledger every bill lands in. Quick bills (takeaway/delivery) are always main
ledger. → **Confirm or reject before P1.**

---

## 2. Audit — what exists today

### 2.1 Discreet toggle machinery (already shipped, reuse verbatim)
- `src/components/AboutDialog.jsx` — version-tap ×7 within 3s → PIN gate → "Advanced" panel with one row (`Purchase history mode`). Panel loads state only when open.
- `electron/ipc/settings.js` — `PROTECTED_KEYS = {'hide_non_tp'}` blocks `settings:set`/`setMany` for the key; `settings:setNonTpHidden({pin})` verifies PIN against active owner rows **server-side**, throttles attempts per scope, flips the setting, `saveDb()`.
- Enforcement is server-side: `inventory.js:10` and `purchases.js:16` read `hide_non_tp` inside handlers and shape results. Renderer never decides.
- `Settings.jsx` has **no** remaining visible section for it (confirmed: zero matches).

→ Same pattern, second key, second row. Zero new UI surface.

### 2.2 Schema facts that matter
- `tables`: `table_number UNIQUE`, `status CHECK(available|occupied|billing|reserved)`, `floor_name`, `merged_into` (v40). No type/ledger column.
- `bills`: no ledger column. `bill_number` TEXT, allocated by `BillService.allocateNextBillNumber(prefix)` from `bill_sequences(prefix, next_number)` — **already supports multiple prefix rows**; migration 17/phase6 just pruned it to the configured prefix. A second row = parallel series for free.
- `orders.table_id` → `tables.id`; `bills.order_id` → `orders.id`; `bill_items.bill_id`; `payments.bill_id`; `kot_tickets.order_id`; `bar_orders.order_id`. One flag on `bills` + one on `orders` covers the whole tree.
- `stock_movements` for sales: `reference_type='bill', reference_id=bill_id, bill_item_id` (`StockConsumptionService.js:102/149`). Excise can resolve ledger via JOIN — **no column needed on `stock_movements`**.
- Migration tip: **43**. Next = **44**.
- `categories.item_type` ∈ `bar|kitchen` exists; `PosScreen.jsx:1031-1033` already derives "bar category ids" from `is_liquor` items + `item_type='bar'`. Liquor-only filter for alt tables reuses this.

### 2.3 Leak inventory — every read path that would expose alt rows when OFF

Legend: **F** = must filter `ledger=0` unless visible · **A** = always exclude (excise) · **G** = guard/block · **—** = no change

| File | Handler | Reads | Action |
|---|---|---|---|
| `ipc/tables.js` | `tables:getAll` | tables + active orders | **F** — drop alt tables entirely when OFF |
| | `tables:getFloors` | tables | **F** — alt floor name hidden when OFF |
| | `tables:mergeGroup` | tables | **G** — refuse cross-ledger merge |
| | `tables:delete` / `update` | tables | **G** — alt tables not editable from Tables settings when OFF (they're invisible anyway); when ON allow rename only |
| `ipc/billing.js` | `getRecent`, `getByDateRange`, `getTableBills`, `getBilledOrder`, `getBillByOrder` | bills | **F** |
| | `getTodayStats` | bills | **F** (bill_count, total, khata, cash) |
| | `getKhataBills`, `getKhataSummary`, `getTableKhata`, `khataStatementToPDF` | bills | **F** |
| | `getKitchenHistory`, `getBarHistory` | orders/bills | **F** |
| | `getBill`, `printBill`, `billToPDF`, `cancelBill`, `collectKhata`, `completePayment` | by id | **—** (only reachable via a visible list; backend stays id-based) |
| | `generateBill` | writes | **write path** — stamp ledger from table, alt prefix, see §3.3 |
| `ipc/orders.js` | `getActiveByTable`, `getTableOrders`, `getHeld`, `getById` | orders | **F** on list handlers; `getHeld` especially (held alt order would surface) |
| | `orders:transfer` | orders/tables | **G** — refuse cross-ledger transfer |
| | `getActiveQuickBill` | orders | **—** (quick bills always main) |
| `ipc/kot.js` | `kot:getAll`, `getPendingCount` | kot_tickets ⋈ orders | **F** — alt tables are liquor-only so no KOT fires, but history filter is still cheap insurance |
| `ipc/bar.js` | `bar:getAll`, `getPendingCount` | bar_orders ⋈ orders | **F** — bartender screen shows past alt tickets otherwise |
| `ipc/reports.js` | `dashboard`, `salesByDate`, `topProducts`, `categoryRevenue`, `paymentMethods`, `endOfDay`, `exportCSV`, `liquorMargin` | bills/bill_items/payments | **F** (27 SQL sites) |
| | `inventoryValue` | inventory | **—** |
| `ipc/shifts.js` | `shifts:getStats` (L172, L185), `close`, `getById`, `getHistory` | bills/payments | **F** — day-close excludes alt money; owner reconciles via Advanced summary |
| `ipc/customers.js` | `customers:history` (3 sites) | bills | **F** |
| `ipc/inventory.js` | `inventory:getMovements` | stock_movements | **F (decision)** — see §5 Q3 |
| `ipc/maintenance.js` | `admin:resetPreview` / `resetData` | bills/orders | **—** wipe includes alt rows (counts shown should include them — owner-only screen) |
| `ipc/excise.js` + `ExciseReportService.buildExciseDataset` | stock_movements ⋈ bill_items | **A** — LEFT JOIN bills on `reference_type='bill' AND reference_id=b.id`, drop `b.ledger=1` regardless of toggle |
| `ipc/excise.js` | `scmSalesPreview`, `exportScmSales` | bill_items | **A** |
| `ipc/docs.js` | `docs:pdf/print/saveCsv` | renderer-supplied rows | **—** (consumes already-filtered data) |
| `BillingTransactionService.cancelBill/completePayment` | by id | **—** |
| `PaymentService.*` | by id | **—** |

**Renderer-side tells (not SQL, still leaks):**
- `PosScreen` table grid — alt tables rendered from `tables:getAll` → covered by F.
- `MenuBrowser` on an alt table — must receive `liquorOnly` and hide kitchen categories + food items (`PosScreen.jsx:329` builds `foodItems`; `:1031` builds bar ids).
- TopBar / Dashboard chips — all fed by `getTodayStats` / `reports:dashboard` → covered.
- Bar stock counter numbers drop with no visible bill — **inherent**; cannot be hidden without breaking inventory. Owner accepts.

---

## 3. Design

### 3.1 Schema — migration 44 (`database/db.js`, guarded with `hasColumn`)
```
ALTER TABLE tables ADD COLUMN ledger INTEGER NOT NULL DEFAULT 0
ALTER TABLE orders ADD COLUMN ledger INTEGER NOT NULL DEFAULT 0
ALTER TABLE bills  ADD COLUMN ledger INTEGER NOT NULL DEFAULT 0
CREATE INDEX IF NOT EXISTS idx_bills_ledger  ON bills(ledger)
CREATE INDEX IF NOT EXISTS idx_orders_ledger ON orders(ledger)
INSERT OR IGNORE INTO bill_sequences (prefix, next_number) VALUES ('<ALT>-', 1)
INSERT OR IGNORE INTO settings (key,value) VALUES ('ledger_alt_visible','false')
INSERT OR IGNORE INTO settings (key,value) VALUES ('ledger_alt_prefix','<ALT>')
-- seed 4 tables: ledger=1, floor_name=<ALT FLOOR>, table_number <N1..N4>
```
Also add to `database/schema.js` for fresh installs. `tables.table_number` is
UNIQUE — seed names must not collide with existing Deepali tables (check live
DB before picking).

### 3.2 Visibility resolver (one helper, main process only)
`electron/utils/ledger.js` → `altVisible(db)` reads `ledger_alt_visible`.
Every **F** handler appends `AND x.ledger = 0` when `!altVisible(db)`.
Excise handlers **always** append it. Renderer never receives the flag's
meaning — it only gets rows.

### 3.3 Write path (`BillingTransactionService.generateBill`)
- Resolve `tables.ledger` for `tableId` (quick bills → 0).
- `orders.ledger` stamped on create/find; `bills.ledger` stamped on insert.
- Prefix: `ledger=1 → ledger_alt_prefix` else `bill_prefix`. `allocateNextBillNumber` already handles any prefix → `<ALT>-0001`.
- Guard: alt order containing a non-liquor item → reject (`ALT_LIQUOR_ONLY`) — server-side backstop for the menu filter.
- `completePayment` khata path unchanged — khata rows inherit via `bills.ledger`.
- Stock consumption unchanged (physical stock stays honest).

### 3.4 Toggle IPC (mirror of `setNonTpHidden`)
- `settings:setAltLedgerVisible({pin})` — same PIN check + throttle scope `'ledger_alt'`, flips `ledger_alt_visible`.
- **OFF-guard**: before flipping to false, count `orders WHERE ledger=1 AND status IN ('open','held','billed')`; if > 0 return `{success:false, code:'ALT_OPEN_ORDERS', count}` — "settle open bills first". Pending khata is allowed (hidden, not lost).
- `ledger:altSummary` — returns `{today_count, today_total, cash, khata_pending, open_orders}` **only when visible**, else `{}`. Feeds the Advanced panel so the owner can reconcile the physical till surplus.
- Add `'ledger_alt_visible'`, `'ledger_alt_prefix'` to `PROTECTED_KEYS`.
- Preload: `settings.setAltLedgerVisible(pin)`, `ledger.altSummary()`.

### 3.5 UI
- **AboutDialog Advanced panel**: second row `Register B` (neutral label) with On/Off chip + button (reuses PIN gate); below it, when ON, the summary lines (count · ₹total · khata pending · open). OFF-guard error shown inline.
- **PosScreen header**: 6px dot, muted colour, rendered when `ledger_alt_visible==='true'` (read via existing `settingsStore`). No tooltip, no text.
- **PosScreen table grid**: alt tables arrive from `tables:getAll` only when ON — no renderer logic; their floor groups naturally.
- **MenuBrowser**: when `selectedTable.ledger===1` → pass `liquorOnly` → categories limited to bar ids (`PosScreen.jsx:1031` set), items to `is_liquor`. Quick-bill / normal tables unchanged.
- **CartPanel**: no change — receipt prints identically, bill number carries alt prefix.
- **Tables settings screen**: alt tables hidden when OFF (via `getAll`); when ON they show in their floor and can be renamed, not deleted/moved to another ledger.

### 3.6 Edge rules
- Merge: `tables:mergeGroup` rejects mixed ledgers.
- Transfer: `orders:transfer` rejects mixed ledgers.
- Cancel/void alt bill: only reachable when ON (lists filtered) — no extra gate.
- Restart: setting persists → state unchanged.
- Backup/restore: untouched (full DB).
- `admin:resetData` bills scope: includes alt rows; preview counts shown to owner include them.

---

## 4. Phases

| # | Scope | Files |
|---|---|---|
| **P0** | Migration 44 + schema.js + `utils/ledger.js` + PROTECTED_KEYS + `setAltLedgerVisible` + `ledger:altSummary` + preload | `database/db.js`, `database/schema.js`, `electron/utils/ledger.js`, `electron/ipc/settings.js`, new `electron/ipc/ledger.js`, `electron/preload.js`, `electron/main.js` |
| **P1** | Write path: ledger stamp, alt prefix, liquor-only backstop, merge/transfer guards | `services/commercial/BillingTransactionService.js`, `ipc/tables.js`, `ipc/orders.js` |
| **P2** | Read-path filters — all **F** rows in §2.3; excise **A** rows | `ipc/tables.js`, `billing.js`, `orders.js`, `kot.js`, `bar.js`, `reports.js`, `shifts.js`, `customers.js`, `inventory.js` (if Q3=yes), `ExciseReportService.js`, `ipc/excise.js` |
| **P3** | UI: Advanced row + summary, header dot, liquorOnly menu | `AboutDialog.jsx`, `PosScreen.jsx`, `MenuBrowser.jsx` |
| **P4** | QA matrix (§6) + `tests/ledger.test.js` (in-memory sql.js: migration, prefix series, filter on/off, excise exclusion, off-guard) | `tests/` |

---

## 5. Open questions (answer before P0)
1. **Table-driven vs global** — confirm §1 interpretation (alt tables = alt ledger; normal tables stay normal even when ON).
2. **Names**: alt prefix text (e.g. `P`, `R`, `S`), the 4 table numbers, and their floor name — all must read as innocuous on the POS grid when ON and must not collide with existing Deepali table numbers.
3. **Stock movement history** (`inventory:getMovements` / BarStock movements modal): hide alt-bill sale rows when OFF? Counter numbers still drop either way. Recommend **yes** — the row would show `sale · bill #<id>` with no matching bill.
4. **Bar tickets** on alt tables: fire `bar_orders` normally (bartender sees the table name while ON), or skip bar ticket for alt tables entirely? Recommend **fire normally** — otherwise service flow differs and staff notice.

---

## 6. QA matrix (P4)

| Check | OFF | ON |
|---|---|---|
| POS table grid shows alt tables | ✗ | ✓ |
| Floors list contains alt floor | ✗ | ✓ |
| Menu on alt table shows food | n/a | ✗ |
| Bill on alt table numbered `<ALT>-nnnn`; main series unchanged | — | ✓ |
| Recent bills / date range / table bills include alt | ✗ | ✓ |
| Today stats, dashboard, EOD, CSV include alt | ✗ | ✓ |
| Khata list / summary / statement / customer history include alt | ✗ | ✓ |
| Shift stats include alt cash | ✗ | ✓ |
| KOT / Bar screens list alt tickets | ✗ | ✓ |
| Held orders list alt | ✗ | ✓ |
| Excise daily / monthly / litre / FLR-4 / SCM include alt sales | ✗ | **✗** |
| Counter stock decremented by alt sale | ✓ | ✓ |
| Toggle OFF with open alt order | — | refused |
| Restart preserves state | ✓ | ✓ |
| Merge / transfer across ledgers | refused | refused |
| Header dot | ✗ | ✓ |
| Advanced summary numbers match alt bills | `{}` | ✓ |
