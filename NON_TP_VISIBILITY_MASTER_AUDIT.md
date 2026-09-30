# NON-TP VISIBILITY MODE — MASTER READ-ONLY FORENSIC AUDIT

**Scope**: HotelBarDost app (Electron main + React renderer + sql.js SQLite at `%APPDATA%\samindra\samindra.db`). Read-only audit; no code, schema, data, or config was changed. Every claim below cites the file/handler where it was verified.

**Purpose**: Produce a production-safe implementation specification for a new **OWNER-ONLY, PIN-PROTECTED** "Hide Non-TP" visibility mode — presentation/reporting only, never data mutation.

---

## §1. Executive Summary

The application already has a complete, mature "Non-TP" concept — but only inside the **excise reporting layer**. `ExciseReportService.buildExciseDataset` replays every `stock_movements` row and computes a per-item **exempt pool**: any `in` movement that is not tied to a non-exempt purchase is Non-TP. The register (FL-3A, FL-3/chatai, monthly, litre-wise, FLR-4) already excludes exempt receipts and consumes exempt stock first (or TP-first per a dated marker). `inventory:getStockPools` exposes the same split to the Bar Stock screen, which is the **single most NTP-exposing surface in the operational UI** (proportional TP|NTP bars, "NTP first / TP first" toggles, legend text "direct purchase — never in excise").

Purchases expose Non-TP via `purchases.excise_exempt` (`DIRECT` badge in Purchase History, a checkbox in Purchase Entry, the "Direct Purchases (No TP)" report tile). Bills/sales have **no TP provenance at all** — `bill_items`/`order_items` link to inventory, not to purchases; the only sale→source attribution is the computed `exempt_out` split inside the excise replay. There is no product-level TP flag: `inventory_items` has no TP/exempt column.

The security posture needs two non-negotiable upgrades before this feature is safe: **no IPC handler performs any authorization check** (role checks live only in `RoleGuard` in the renderer) and **PINs are stored plaintext** with the comparison string `user.pin !== pin` in `auth:loginWithPin`. The toggle must be gated by a **new main-process IPC that re-verifies the owner PIN server-side**; anything else is cosmetic security.

**Verdict**: `SAFE TO IMPLEMENT NOW` for purchases/pool/stock-badge/report-tile visibility; `BUSINESS DECISIONS REQUIRED` for "hide Non-TP products in POS" (item has no TP flag — only stock does), for bill/report line filtering (no sale→purchase link exists), and for the mode-status indicator.

---

## §2. Data Model — canonical fields

| Table | Column | Type | Role in TP/Non-TP |
|---|---|---|---|
| `purchases` | `tp_number` | TEXT '' | Displayed TP identity. Written by TP import (`auto_tp_no`) or manual entry; updatable via `purchases:updateTp`. |
| `purchases` | `tp_date` | TEXT '' | TP date, shown in history/PDF. |
| `purchases` | `excise_exempt` | INTEGER DEFAULT 0 | **The canonical Non-TP flag.** `1` = direct/no-TP purchase. Set at create (`purchases:create` line ~208: `data.excise_exempt ? 1 : 0`), cleared by `purchases:updateTp` when a real TP is supplied (`electron/ipc/purchases.js:303-306`). Migration v28 (`database/phase8_excise_exempt_migrations.js`). |
| `purchases` | `manual_tp_no`, `transporter_*` | TEXT | Aux TP metadata; not used for classification. |
| `purchase_items` | `tp_no` | TEXT NULL | Per-line TP string copied at commit; **not used by any classification logic** — decorative/history only. |
| `purchase_items` | `purchase_id`, `inventory_item_id` | — | Link used to tag `stock_movements.purchase_item_id`. |
| `inventory_items` | (none) | — | **No TP/exempt flag exists on the product.** `is_liquor`, `excise_class`, `origin` are excise-classification fields, not TP state. |
| `stock_movements` | `purchase_item_id` | INTEGER | Written by `StockService._insertMovement` when `referenceType='purchase'`. The **only** physical link from a stock receipt to its purchase. |
| `stock_movements` | `reason` | TEXT | Markers: `pool_tp_first` / `pool_ntp_first` / `clear_tp` / `stock_zero_reset` / `opening_stock` / `stock_set`. Drives pool-consumption priority. |
| `stock_movements` | `reference_type`, `reference_id` | — | `'purchase'` (receipts), `'bill'`, `'order'`, `'adjustment'`, `'opening'`, `'manual'`. |
| `bill_items` / `order_items` | `inventory_item_id`, `consumption_movement_id` | — | Sale → inventory link and sale → OUT movement link. **No purchase_item_id / TP field.** |
| `menu_items` | `inventory_item_id` | — | Peg/bottle → inventory link. No TP field. |
| `settings` | `key`, `value` | TEXT | All strings; `settings:set`/`setMany` are the persistence channel. |
| `users` | `pin`, `pin_hash`, `role` | — | `pin` is **plaintext** 4-digit; `pin_hash` column exists (v17) but is **unused** — no code reads it. Roles: owner/manager/cashier/kitchen/bar. |

### Classification rule actually used by the app (verified in `ExciseReportService.js:266-270`)

A stock `in` movement is **excise-visible (TP)** iff `reference_type='purchase'` AND its purchase has `excise_exempt=0`. It is **Non-TP/exempt** iff `reference_type!='purchase'` OR `excise_exempt=1`.

**Consequences (canonical matrix)**:

| Record state | App's classification |
|---|---|
| TP-imported purchase (tp_number set, exempt=0) | TP |
| Manual purchase, exempt=0, `tp_number=''` | **TP/excise-visible** — a no-TP-number receipt is still excise-tracked unless exempt flag is set |
| Purchase exempt=1 (with or without tp_number) | Non-TP |
| Purchase exempt=1 then TP added via Edit TP | Converts to TP on original date (exempt cleared — `purchases:updateTp`) |
| Manual Adjust 'in' / Opening Stock / `inventory:setStock` / `setStockBulk` | Non-TP (not purchase-linked) |
| Draft purchase | No stock yet → nothing to classify |
| Cancelled confirmed purchase | Reversed by `ReversalService`; reversal pairs excluded from the dataset |
| NULL/malformed legacy 'in' movement with no purchase ref | Non-TP |

`purchase_items.tp_no` is ignored for classification — **do not use it**.

---

## §3. Data Flow — IMPORT → REPORT

```
TP file → import:previewTP (tpPreview.js: parse, supplier/item match, tp_warning)
        → import:commitTP (tpCommit.js: INSERT purchases status='draft', tp_number=auto_tp_no,
                           purchase_items.tp_no; excise_exempt NOT written → stays 0 → TP)
Manual/direct purchase → purchases:create/update (excise_exempt checkbox → 0/1)
Confirm → PurchaseService.confirmPurchase → StockService.addToStore per item
        → stock_movements 'in' (reference_type='purchase', purchase_item_id set)
Cancel → ReversalService reverses the 'in' movements
Sale  → StockConsumptionService.consumeForBillItem
        → liquor: consumeFromCounter (peg×qty/bottle); food w/ recipe → ingredients; else store
        → stock_movements 'out' (bill_item_id, order_item_id)
Excise→ buildExciseDataset replays ALL movements → exempt pool per item
        → sale `exempt_out` portion attributed to Non-TP pool (pool priority markers)
        → register shows only excise-tracked stock; exempt_in computed but never rendered
BarStock → inventory:getStockPools → {physical, tp, non_tp, priority} per item
```

**Key structural fact**: TP-ness is a property of **stock quantity**, not of the product or the sale. Two bottles of the same SKU in the same counter bucket can be one TP + one NTP. Sales do not record which pool they drew — that is reconstructed chronologically by the replay.

---

## §4. Auth / RBAC / PIN architecture

- **Roles**: `users.role` ∈ owner/manager/cashier/kitchen/bar. Enforced **only** by `RoleGuard` in `src/App.jsx` (route map below) and `Sidebar.jsx` nav hiding. Kitchen/bar land on ServiceBoard.
- **PIN storage**: `users.pin` plaintext 4-digit (`auth.js`: `if (user.pin !== pin)`). `auth:loginWithPin` returns the full session user. `auth:setPin` (4-digit numeric) callable by anyone through IPC.
- **PIN UX**: `PinScreen.jsx` (staff grid → pad; 5 wrong → 30 s lockout) and `PinOverlay.jsx` (idle/resume re-auth; same lockout pattern). Both are reusable patterns for the owner PIN modal.
- **Session**: localStorage `samindra_session` + `samindra_owner_autologin` (owner auto-login token, `authStore.js`). Forgivable via DevTools — cannot be the security boundary.
- **DevTools**: **enabled in production** (`main.js:138-142` opens on Ctrl+Shift+I unconditionally). Any staffer can invoke any IPC directly. All authz below is "renderer-only" — treat IPC as the real attack surface.
- **No IPC authz exists anywhere** — `settings:set`, `users:*`, `purchases:updateTp`, `inventory:setPoolPriority` all accept any caller, any `userId` param is self-asserted.

**Attack paths relevant to this feature**: (a) DevTools → `settings:set('hide_non_tp','false')` bypasses everything if the flag is a plain setting; (b) `auth:loginWithPin` brute-force is unthrottled main-side (lockout is renderer-only); (c) renderer-side "owner-only" gating is trivially bypassed.

---

## §5. Settings persistence audit

- Store: `settings` table (key TEXT PK, value TEXT) via `settings:getAll/get/set/setMany` (`electron/ipc/settings.js`). Values always `String()`. `saveDb()` after every write.
- Defaults are seeded `INSERT OR IGNORE` in `database/db.js` (~line 1373) — a `hide_non_tp` default `'false'` belongs there.
- Behavior: survives restart/app update; **survives backup/restore and DB swap** (setting lives in the DB file itself — restoring an old backup restores the old flag value); new device/fresh seed = `'false'`. Per-database (== per-client) scope. Global, not per-user.
- Canonical home for the mode flag: `settings.hide_non_tp` — but writes must go through a protected channel (see §25), not `settings:set`.

---

## §6. Entry point design — answers to the audit questions

| Question | Recommendation (grounded in current architecture) |
|---|---|
| Where does the control live? | `/settings` — already `RoleGuard(['owner'])` in `App.jsx:379` and hidden from non-owner nav (`Sidebar.jsx:36`). A new "Privacy / Visibility" section fits the existing `Section` + `saveSection` pattern in `Settings.jsx`. |
| Visible before PIN? | The label can be visible to the owner; the toggle write requires fresh owner PIN each time (see §25). Non-owners should not even see the route — already true. |
| Owner-only vs Manager? | Owner-only. Manager has `/settings` denied at route level already; keeping it inside Settings gives role gating for free. |
| Cashier navigates to `/settings` directly? | `RoleGuard` renders Access Denied — already handled. |
| Direct IPC? | **Currently unprotected.** Must add `visibility:setNonTpHidden({userId,pin,value})` in main that loads the user, checks `role==='owner'` AND `pin` match, server-side. Never accept a `role` claim from the renderer. |
| Failed PIN attempts? | Mirror existing UX (shake + error toast + 5-attempt→30 s lockout), but the lockout must also live main-side for IPC calls — a `Map<userId,{fails,lockedUntil}>` in the auth module is ~15 lines. |
| Should staff see mode status? | **No** — a badge saying "Non-TP hidden" exposes that Non-TP exists. |
| Owner-only indicator? | Yes — small lock chip in Settings only (owners are the only ones who can open that screen). Optional: toast on toggle. |

Least-discoverable legitimate entry: keep it inside the existing owner-only Settings screen, not a new nav item, not a URL. Settings is already the least-visible screen (owner-only, bottom of sidebar).

---

## §7. Screen-by-screen exposure audit

| Screen (route, roles) | NTP exposure today | Hide-Non-TP action |
|---|---|---|
| **BarStock** `/bar-stock` (owner/manager) | **HIGHEST**: per-row TP\|NTP split bar with quantities, "Sell first NTP/TP" segmented toolbar + per-row switch, legend "NTP direct purchase — never in excise", movements modal (reasons include pool markers + 'clear_tp'), ExportMenu exports the same rows | Remove split bar + sell-order controls + legend when mode on; movements modal can stay (physical audit) but pool-marker `reason` strings should be suppressed/redacted |
| **Purchases** `/purchases` (owner/manager) | `excise_exempt` checkbox in entry form; TP import flow; DIRECT-state entries in list | If mode on: hide exempt rows from list + hide the checkbox? — **caution**: hiding the checkbox prevents entering new direct purchases; better keep checkbox (owner/manager only anyway) but hide exempt rows + their "DIRECT" identity |
| **PurchaseHistory** `/purchase-history` (owner/manager) | `DIRECT` badge per row (line 381), `purchaseSource()` classifier, Edit TP action, summary chips count/total/due include exempt rows | Filter exempt rows out + recompute chips; hide Edit-TP on… n/a (rows gone) |
| **Reports hub** `/reports` (owner/manager/cashier) | "Direct Purchases (No TP)" tile + `DirectPurchasesPanel` (filters `purchases.getAll` by `excise_exempt`) | Hide the tile entirely when mode on — presence of the tile leaks the feature's existence to cashiers |
| **SupplierPurchasePanel** | Groups all purchases incl. exempt | Exempt rows included in supplier totals → decide: exclude (totals shift) or leave (leak via numbers) |
| **Excise** `/excise` (owner/manager) | Register already hides exempt stock; TP column shows real TPs; SCM export = excise sales only | **Unaffected** — statutory layer stays unchanged |
| **POS/Tables/PosScreen** (owner/manager/cashier) | No TP/NTP anywhere; menu tiles show `counter_stock` only | Nothing to hide visually. Only relevant if "product is NTP" becomes a hideable state — see §9 blocker |
| **KitchenStock, MenuItems, Recipes, Menu** | No TP fields | No action |
| **Dashboard** | Counts include NTP-sourced sales/stock with no labels | No labels to remove; totals unchanged |
| **Khata, Customers, Expenses, ServiceBoard, KOT/Bar boards, Users, Backup, Diagnostics** | No TP fields | No action |
| **TopBar / global search / autocomplete** | No TP surface | No action |
| **PinScreen** | `Lock` icon = has-pin badge; client pill switcher not present in this checkout | No action |

---

## §8. Critical sales/bill audit

- A sale's TP association is **not stored**. `bill_items.inventory_item_id` → `consumption_movement_id` → `stock_movements 'out'`; the 'in' counterpart is found only by chronological pool replay (`exempt_out`).
- **There is no such thing as "a Non-TP bill"** in the data — only "a sale whose consumed stock was attributed N-sourced". A bill mixing TP and Non-TP stock of the same item is split mid-line by the pool math.
- Consequence: hiding "Non-TP sales/bills" is **not definable** without inventing semantics. Per-line hide would corrupt bill totals (line_total, grand_total, tax, item count, payment, khata outstanding are all bill-level). **Do not filter bill rows/lines.**
- Bill items have no direct TP reference — do not invent one; the spec (§29) keeps bills untouched.

---

## §9. Stock audit — what "hide" can and cannot mean

- `store_stock`, `counter_stock`, `current_stock` on `inventory_items` are **single buckets with no TP dimension** — physically filtering `inventory_items` rows is wrong (spec explicitly forbids it) and impossible for mixed-pool items anyway.
- The only TP/NTP split is **computed** by `getStockPools` (`ExciseReportService.js:1132`) = replay → `exemptOnHand` capped at physical. Per item: `{physical, tp, non_tp, priority}`.
- Hide-Non-TP can therefore only ever hide **the split UI + the exempt purchases + report tiles**. Physical quantities (`current_stock`, counter badges in POS) cannot be reduced by the NTP portion without lying about what is on the shelf — and the spec forbids changing totals.
- Mixed-source items (TP 3 + NTP 2 on one SKU) are the norm after any direct purchase of a stocked brand — the spec's warning is real: **item-level filtering is architecturally impossible**.

---

## §10. Report audit — full matrix

| Report | Source (handler) | TP traceable? | NTP filter possible? | Totals affected? | PDF | Export | Risk |
|---|---|---|---|---|---|---|---|
| FL-3A Daily register | `excise:getDailyRegister` → `getDailyRegisterData` | Yes (exempt excluded by design) | Already excluded | Already excluded | `exportDailyPDF` | CSV (renderer, excise rows only) | None — unchanged |
| FL-3 Chatai | `excise:getChatai` → `getChataiData` | Same | Same | Same | `exportChataiPDF` | — | None |
| Month-wise statement | `excise:getMonthlyStatement` | Same | Same | Same | `exportMonthlyPDF` | — | None |
| Litre-wise | `excise:getLitreStatement` | Same | Same | Same | `exportLitrePDF` | — | None |
| FLR-4 | `excise:getFLR4` | Same | Same | Same | `exportFLR4PDF` | — | None |
| SCM sales file | `excise:exportScmSales` | Excise-tracked sales only | Already excluded | — | xlsx | None |
| Direct Purchases | `DirectPurchasesPanel` → `purchases:getAll` + `excise_exempt` filter | By definition | Hide the whole panel | n/a | docs:pdf via reportDoc | Leak if tile left |
| Supplier-wise Purchase | `SupplierPurchasePanel` → `purchases:getAll` | Row-level (`excise_exempt` field present) | Yes (filter rows) | Yes — supplier totals drop | reportDoc→docs:pdf | Decision needed |
| Bill-wise / Table-wise / Daily / Payment / Item / Brand / Liquor-margin / Category sales | `billing:getByDateRange`, `reports:*`, `reports:liquorMargin` | **No TP link** | Cannot filter by TP source | n/a — leave unchanged | reportDoc→docs:pdf | Bills stay whole |
| Inventory Value | `reports:inventoryValue` | No | Cannot (mixed pools) | Would change value if filtered — **don't** | reportDoc | Leave unchanged |
| Dashboard | `reports:dashboard` | No | n/a | n/a | — | Unchanged |
| End-of-day | `reports:endOfDay` | No | n/a | n/a | — | Unchanged |
| Khata statement PDF | `billing:khataStatementToPDF` | No | n/a | n/a | PDF | Unchanged |
| `reports:exportCSV` (sales/inventory) | bills / inventory_items | No | Partial (inventory rows carry no TP) | Yes if filtered — **don't** | CSV | Unchanged |

**Statutory decision**: excise reports are already Non-TP-free *by construction*. The mode must **not** touch `ExciseReportService` — it would be a double-filter and could unbalance the register.

---

## §11. Excise safety

Exempt handling is deliberately the *opposite* of this feature: excise hides exempt stock always (that's the law-facing view); "Hide Non-TP" hides exempt *references* in the operational view. The two must not interact — excise data functions take no flag and must keep working identically in both modes. `m.exempt_out`, `poolAfter`, `exemptOnHand`, `exciseClosingAt` stay as the single source of truth for the register AND for `getStockPools` (which the hide-mode UI simply stops calling/rendering).

---

## §12. Bill / receipt audit

Receipt (`buildReceiptHTML` in `billing.js`), bill PDF (`billing:billToPDF`), UPI QR, print preview — all render items + totals with zero TP content. eBill/WhatsApp/SMS share (`src/utils/billShare.js`) is text generated from bill fields — no TP content. **Nothing leaks; nothing to change.** Filtering lines here would corrupt `line_total`/`grand_total`/`gst_amount`/khata outstanding — explicitly forbidden.

---

## §13. POS audit

Menu comes from `menu:getItems` (joins `inventory_items` for `counter_stock`, `bottle_size_ml`, `is_liquor` — no TP fields). Brand tiles/peg chips/bottle chips (`MenuBrowser`), search, barcode (`menu:findByBarcode`), typeahead, recently-used, cart, table bill, takeaway/delivery/quick bill — **no TP surface exists**. The only conceivable change is hiding "NTP-only products", which requires a definition that does not exist (§9) — flagged as a business decision; default = no change.

---

## §14. Purchase screen audit

- `purchases:getAll` returns `*` (includes `excise_exempt`, `tp_number`, `notes` 'TP import …'). Consumers: Purchases list, PurchaseHistory, SupplierPurchasePanel, DirectPurchasesPanel.
- `purchases:getById` returns header + items incl. `purchase_items.tp_no`.
- Entry form owns the `excise_exempt` checkbox (`Purchases.jsx:54`) — the *creation* path for NTP.
- Consequences of hiding exempt purchases: history chips (count/total/due) change; supplier totals change; `purchases:lastRates` (rate autocomplete) could still leak an NTP rate if it doesn't filter — must be audited at implementation; Edit-TP modal unreachable for hidden rows (acceptable — mode implies owner accepts this); draft exempt purchases vanish → a draft mid-edit could be "lost" to the operator (UX warning needed at toggle time if exempt drafts exist).

---

## §15. Search + autocomplete audit

Product lookups: `menu:getItems`, `menu:findByBarcode`, `purchases:lastRates` (rate/typeahead for purchase entry), `inventory:getAll`, TP-preview `matchItem`/`matchSupplier` (in-file matching over inventory/suppliers). Customer search is unrelated. No global search exists. Only `lastRates` could leak NTP purchase prices into the entry form typeahead — minor.

---

## §16. Export / PDF / print / backup leak paths

| Path | Leak vector |
|---|---|
| `docs:pdf`/`docs:print`/`docs:saveCsv` | Descriptor built **in renderer** from already-fetched data (`src/utils/reportDoc.js`) — filter the IPC data and exports are clean automatically |
| `excise:*PDF` / `excise:print` | Server-side builders (`EXCISE_DOCS` in `excise.js`) — already exempt-free |
| `excise:exportScmSales` | Server-side, excise sales only |
| Excise CSV (renderer Blob in `ExciseRegister.jsx:233`) | Excise rows only |
| `reports:exportCSV` | bills/inventory — no TP fields exported |
| BarStock ExportMenu | Exports what's rendered incl. pool context if columns added — verify descriptor at implementation |
| PurchaseHistory export | Contains `DIRECT`/tp_number column — must follow the same row filter |
| **Backup/restore/export folder** (`backup.js`) | Copies the raw .db — contains *everything*. Owner-only screen already; document as accepted (backup = full data by nature) |
| Khata statement PDF | No TP content |
| Bill print/PDF/share | No TP content |

---

## §17. Persistence & lifecycle

Mode flag `hide_non_tp` (string `'true'/'false'`) in `settings`. Default `'false'` (seed via `INSERT OR IGNORE` defaults list + `hasColumn`-style guarded insert is unnecessary — plain key). Survives: restart, app update (settings table untouched by migrations), backup/restore (travels with the DB — restoring an old DB restores its flag). Fresh install/new DB = off. Read pattern: `settings:getAll` already loads everything into `settingsStore` — the flag is readable by any role (it's just a row in a dump-all table); visibility of the *value* to staff is a business decision (recommend: harmless — the UI it controls is owner/manager-facing anyway).

---

## §18. Owner PIN security audit

- Storage: `users.pin` **plaintext**; `pin_hash` column exists but unused (dead migration artifact).
- Verification: `auth:loginWithPin` — returns session on match; callable unlimited times from DevTools; **no main-side throttle** (30 s lockout is renderer state only).
- Renderer never sees the pin (SELECT * would expose it — verify `users:getAll` doesn't return `pin`/`password_hash` at implementation; `auth:getActiveUsers` returns limited fields).
- Reuse for this feature: **do not** reuse `loginWithPin` as the gate (it logs the user in / returns session). Add a dedicated `auth:verifyPin` (or a purpose-built `visibility:setNonTpHidden(pin)`) that checks owner role + pin in the main process, with server-side attempt throttling.
- Attack paths: DevTools IPC replay (primary), forged `userId` params, owner autologin token reuse, plaintext pin readable from the .db file directly (sqlite file — anyone with file access has it; acceptable for a desktop POS, noted).

---

## §19. Staff discoverability

Current owner-only surface: `/settings` + `/backup` routes, sidebar items (Lock icon shown on role-gated items). Recommendation: toggle inside Settings → new small "Data Visibility" section, PIN-gated on write. No new nav, no dashboard hint, no global indicator. BarStock pool UI disappearing will itself hint to managers that something changed — accepted; the *control* stays owner-only.

---

## §20. Mixed data / edge cases (conceptual pass)

1. TP-only brand — nothing to hide; row unchanged, pool bar shows TP only → bar already renders "TP only"; mode hides the bar. ✓
2. NTP-only brand — pool bar NTP-only today; under mode, row shows physical stock with no split — indistinguishable from TP-only. ✓
3. Mixed brand — split bar removed; physical total stays. ✓
4. NTP draft purchase — hidden from lists under mode; warn owner at enable-time that N exempt drafts exist.
5. Confirmed NTP purchase — hidden from history/reports; stock already pooled.
6. Cancelled NTP purchase — filtered identically (reversal kept it out of pools anyway).
7. Legacy NULL tp_number, exempt=0 — classified TP by app rule; stays visible. Consistent with §2.
8. Manual Adjust 'in' stock — Non-TP by rule; no purchase row exists to hide; only pool UI changes. ✓
9. Opening Stock import (`inventory:setStockBulk`, reason `opening_stock`) — Non-TP by rule; same as #8.
10. `zeroAll`/`stock_zero_reset` — wipes pool; no residual NTP display.
11. Pool priority markers mid-timeline — history in movements modal may show `pool_tp_first` reason strings to staff → redact reason text for pool markers when mode on.
12. `clear_tp` movements — same redaction.
13. Sale while pool empty — `exempt_out=0`, all excise — unaffected.
14. Bill cancelled after NTP-consumed sale — reversal handled by ledger replay; no UI change.
15. eBill/WhatsApp/PDF/thermal — no TP content; unaffected.
16. Multi-bill payment / partial khata — bill-level; unaffected.
17. Supplier panel totals — will drop by exempt amounts if rows filtered → decision (recommended: filter rows, totals recomputed — consistent with "dataset excludes Non-TP").
18. Direct Purchases report tile — remove tile entirely (don't show disabled tile — its existence leaks).
19. `purchases:lastRates` — filter exempt purchase ids or accept minor leak (recommended: filter).
20. Movements modal export — same filter as table.
21. Owner re-disables mode — everything reappears instantly (pure view filter, zero data touched). ✓
22. Toggle while a manager has BarStock open — UI updates on next load; in-flight pool toggles still write markers (harmless; hidden control only).
23. Multiple owners — PIN of any owner works (spec: verify `role==='owner'`, not a specific user).
24. Owner with no PIN set — gate requires `hasPin`; prompt owner to set PIN first via existing `auth:setPin` flow (owner-only path already exists in Users screen).

---

## §21. No silent calculation changes

VISIBILITY FILTER (allowed): hide exempt purchase rows, hide pool split UI, hide Direct-purchase report tile, redact pool-marker reason strings, filter supplier-panel rows.
BUSINESS CALCULATION (forbidden to change): `current_stock`/`store_stock`/`counter_stock`, movement writes, pool math, `exempt_out` attribution, bill totals/tax/payment/khata, excise registers, `PurchaseService`/`StockService`/`StockConsumptionService`/`ReversalService`, `purchases:updateTp` exempt-clearing semantics.
Counter-invariant rule for every filtered list: **filtered totals must equal sum of visible rows** — never hide a row and keep its contribution (spec's "misleading total" rule). Applies to history chips and supplier totals.

---

## §22. Architecture — where the filter belongs

Layers: React screens → `window.api` (preload) → `ipcMain.handle` (electron/ipc/*) → services → sql.js db.
Centralization already present: purchases via `purchases.js`, pools via `ExciseReportService.getStockPools`, menu via `menu.js`, bills via `billing.js`, reports via `reports.js`, settings via `settings.js`.
**Canonical filter layer = the IPC handlers** (main process), reading `hide_non_tp` once per call from `settings`. Reasons: (a) covers screen + renderer-built exports + DevTools IPC calls uniformly; (b) renderer filtering alone leaks through DevTools/IPC replay; (c) services stay pure (excise service must NOT be flag-aware — it's statutory).

Concrete filter points: `purchases:getAll` (add `excise_exempt=0` predicate when flag on — callers recomputed), `purchases:getById` (return not-found for exempt when flag on, so deep-links/detail views don't leak), `purchases:lastRates` (exclude exempt source rows), `inventory:getStockPools` (return [] or omit `non_tp`/`priority` fields when flag on — recommended: return rows with `non_tp:0`/`tp:physical` so BarStock degrades to a single-color bar without layout breakage, OR return [] and let UI skip the bar entirely — pick [] + UI guard), `inventory:getMovements` (redact pool-marker `reason` strings when flag on).

---

## §23. Performance audit

`getStockPools` already replays the full movement ledger per call — the flag adds one `settings` lookup (indexed PK, microseconds) per IPC call; filtering purchase lists is a WHERE clause on an indexed-ish small table. No perf risk. Renderer: settings already in `settingsStore`; BarStock should read the flag to skip the `getStockPools` IPC entirely when hidden (saves the replay).

---

## §24. Persistence design (final)

`settings.hide_non_tp` = `'true'|'false'`, default `'false'` added to the `db.js` defaults array. Global, per-DB (per-client), survives everything a settings row survives. Toggled at runtime — read fresh per IPC call (no caching), UI reads from `settingsStore` after `loadSettings()`.

---

## §25. Security requirements (spec contract)

1. New IPC `visibility:setNonTpHidden({ pin })` (or `{pin, value}`) in `electron/ipc/settings.js` (or new `visibility.js`): load owner users, require ≥1 owner with matching `pin`; server-side throttle (5 fails → 30 s per userId); write `settings.hide_non_tp`; return `{success}` only.
2. Never accept role/userId claims from renderer for authz; the pin IS the auth.
3. Add `auth:verifyPin({userId, pin})` returning `{success:true/false}` *without* creating a session — used by the PIN modal for UX confirmation; the setter still re-verifies (never trust a prior verify).
4. Keep `settings:set/setMany` away from `hide_non_tp` — blacklist the key in generic setters, or the DevTools bypass stays open.
5. PIN modal: reuse PinOverlay pad UX; failed-attempt UX mirrors existing; do not show "wrong for role" — generic "Incorrect PIN".
6. Preload exposes only `visibility.setNonTpHidden` + the flag via existing `settings:getAll` (read path is unprivileged).

---

## §26. MASTER MATRIX

| LOCATION | CAN SHOW NTP TODAY? | CURRENT SOURCE | FILTER LOCATION | SAFE TO HIDE? | TOTALS RISK | EXPORT RISK | PDF RISK | SECURITY RISK | NOTES |
|---|---|---|---|---|---|---|---|---|---|
| BarStock pool split bar | Yes (qty + NTP label) | `inventory:getStockPools` | IPC + UI guard | Yes | None (physical stays) | BarStock export descriptor | None | Low | Primary surface |
| BarStock "Sell first" toggle | Yes | `inventory:setPoolPriority`/`getStockPools` | Hide control; IPC stays functional | Yes | None | — | — | Low | Writes still valid when hidden |
| BarStock movements modal | Partial (marker reasons) | `inventory:getMovements` | IPC redact reasons | Yes | None | Movements export | — | Low | Physical audit kept |
| Purchases entry form | Yes (exempt checkbox) | local form state | UI: keep checkbox (needed to create) | Yes | None | — | — | Low | Owner/manager only |
| Purchase list/history | Yes (DIRECT badge) | `purchases:getAll` | IPC WHERE | Yes | Chips recompute | History export must use filtered list | reportDoc inherits | Low | Drafts hide too — warn |
| Purchase details modal | Yes | `purchases:getById` | IPC not-found for exempt | Yes | — | — | — | Low | Deep-link safe |
| `purchases:lastRates` | Indirect (rates from NTP buys) | `purchases.js` | IPC WHERE | Yes | None | — | — | Low | |
| Reports hub tile | Yes | `Reports.jsx` static + `purchases:getAll` | UI: remove tile when flag | Yes | — | Panel gone | — | Low | Even tile presence leaks |
| Supplier-wise report | Yes (rows incl. exempt) | `purchases:getAll` | Same IPC filter | Yes | Supplier totals drop by design | reportDoc inherits | reportDoc inherits | Low | Consistent totals |
| Bills/receipts/prints/eBill | No TP content | `billing:*` | None | n/a | None | None | None | — | Never filter lines |
| POS menu/search/cart | No TP content | `menu:*` | None (unless NTP-only-product decision) | n/a | — | — | — | — | Item has no TP flag |
| Excise registers (all 5) | Already excluded | `ExciseReportService` | **Do not touch** | n/a | Register balance | Already clean | Already clean | — | Statutory = always-on version of the rule |
| SCM xlsx | Already excluded | `getScmSalesFileData` | None | n/a | — | Clean | — | — | |
| Dashboard/EndOfDay/Khata/Expenses/Customers | No TP fields | various | None | n/a | — | — | — | — | |
| Inventory Value / stock CSVs | No TP fields | `reports:inventoryValue`, `exportCSV` | None | n/a | Must NOT drop stock value | — | — | — | Physical stock is physical |
| Backup/export DB | Everything | `backup:*` | None — owner-only screen | n/a | — | Full leak by nature | — | Accepted | Documented |

---

## §27. Files likely to change (implementation map)

- `electron/ipc/settings.js` — protect `hide_non_tp` from generic setters; add `visibility:setNonTpHidden` (or new `electron/ipc/visibility.js` + register in `main.js`).
- `electron/ipc/auth.js` — add `auth:verifyPin` + server-side throttle map.
- `electron/ipc/purchases.js` — flag-aware `WHERE excise_exempt=0` on `getAll`, `getById`, `lastRates`.
- `electron/ipc/inventory.js` — flag-aware `getStockPools` (return [] ) + `getMovements` reason redaction.
- `electron/preload.js` — `visibility.setNonTpHidden`, `auth.verifyPin`.
- `src/screens/Settings.jsx` — new small section + PIN modal + toggle.
- `src/components/` — new `OwnerPinModal` (reuse PinOverlay pad pattern).
- `src/screens/BarStock.jsx` — skip pools call + hide split bar/toggle/legend when flag on.
- `src/screens/Purchases.jsx` / `PurchaseHistory.jsx` — rows already filtered by IPC; verify chips use filtered set.
- `src/screens/Reports.jsx` — hide Direct Purchases tile when flag on.
- `database/db.js` — defaults array: `['hide_non_tp','false']`.
- `src/translations.js` — en+mr labels.

## §28. Files that must NOT change

`services/excise/ExciseReportService.js` (statutory math), `services/stock/StockService.js`, `services/commercial/*` (all business logic), `database/schema.js` + all migration files (no schema change needed), `electron/ipc/billing.js` (bills untouched), `electron/ipc/excise.js`, `electron/ipc/reports.js` (no TP source to filter), `electron/ipc/menu.js`, backup machinery, `auth:loginWithPin` semantics.

---

## §29. PROPOSED IMPLEMENTATION — AFTER AUDIT

1. **Flag**: `settings.hide_non_tp`, default `'false'`, inserted via `db.js` defaults (`INSERT OR IGNORE`).
2. **Write path**: `visibility:setNonTpHidden(pin)` — main-process: fetch all `role='owner' AND is_active=1` users, compare pin, per-userId throttle, write setting, `saveDb()`. Renderer gets boolean only.
3. **Read path**: existing `settings:getAll` (all roles can read the flag value — harmless; only owner can write).
4. **Generic-setter guard**: `settings:set`/`setMany` silently skip `hide_non_tp` (or return error) — closes the DevTools bypass.
5. **UI**: Settings → "Data Visibility" section → owner PIN modal → toggle + toast. No nav item, no staff-visible indicator.
6. **IPC filters** (flag on): `purchases:getAll`/`getById`/`lastRates` exclude `excise_exempt=1`; `inventory:getStockPools` returns `[]`; `inventory:getMovements` maps marker reasons to `'stock adjustment'`.
7. **UI consumption**: `settingsStore.getSetting('hide_non_tp')==='true'` → BarStock skips pool fetch and hides split bar/switch/legend; Reports hub drops the Direct Purchases tile; PurchaseHistory chips computed from the (already filtered) dataset.
8. **Explicitly unchanged**: excise stack, stock math, bills, POS menu, physical quantities, backup.

---

## §30. BUSINESS DECISIONS REQUIRED

1. **"Hide Non-TP products in POS/product lists"** — no product-level TP flag exists; stock pools are per-quantity. Options: (a) don't hide products (recommended — nothing is marked NTP at item level); (b) hide items whose *entire* current stock is non-TP (definable via `getStockPools`: `tp==0 && non_tp>0`) — would make sellable liquor vanish from POS; dangerous, needs explicit sign-off.
2. **Supplier-wise report**: include vs exclude exempt purchases (recommend exclude — consistent totals).
3. **Direct Purchases tile**: remove entirely vs grey-out (recommend remove).
4. **Flag visibility to staff**: `settings:getAll` exposes it (recommend accept).
5. **Backup/excise exclusions**: none — confirmed.
6. **Pool-priority writes while hidden**: keep allowed (invisible but functional) — recommend keep.

## §31. FINAL VERDICT

- **SAFE TO IMPLEMENT NOW**: yes — for the defined surface (purchases lists/details, pool UI, report tile, lastRates, movement-reason redaction), behind a real main-process PIN check.
- **BLOCKERS**: none architectural. Two security prerequisites are part of the spec, not optional: protected setter IPC + `settings:set` key blacklist. Without them the feature is security theatre (DevTools toggle).
- **BUSINESS DECISIONS**: §30 items 1–4 (POS product hiding, supplier totals, tile removal, flag readability).
- **DATA-MODEL LIMITATIONS**: no `bill_items`/sale→purchase link (cannot filter sales by source — and must not); no item-level TP flag (cannot hide products cleanly); pool split is computed-only (cannot "show TP stock only" as a physical number in stock screens without lying); `purchase_items.tp_no` is decorative.
- **SECURITY REQUIREMENTS**: §25 in full. Plaintext PINs + unauthenticated IPC + production DevTools are the standing risks this feature must not inherit.
- **RECOMMENDED ORDER**: (1) protected setter + `verifyPin` + setter blacklist → (2) IPC read-filters (purchases, pools, movements) → (3) Settings UI + PIN modal → (4) BarStock/Reports UI consumption → (5) QA the §20 edge cases.
- **FILES LIKELY TO CHANGE**: §27 list.
- **FILES THAT MUST NOT CHANGE**: §28 list.

*Audit complete — no files, schema, or data were modified in producing this document (only this report file was created, as required output).*
