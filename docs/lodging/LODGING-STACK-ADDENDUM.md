# Lodging — Stack & Architecture Addendum

> **SUPERSEDED — kept for reference.** `LODGING-PRD.md` **v1.1** (6 Oct 2026) merged
> every correction from this file and adds new ones (single-transaction POS settlement,
> `saveDb`/`flushDbNow` semantics, seed-via-Enable, Tesseract offline bundling,
> D-16…D-18). **Read the PRD v1.1, not this file.** The only content still unique
> here is §11 below — the codebase facts verified on 6 Oct that answer the PRD's
> open checks.

**Context:** HotelBarDost Lodging is being built as a **separate project in a sibling folder**
(`c:\Projects\Hotel bar dost\hotelbardost-lodging\`), then merged INTO `hotelbardost-app`
as a module. Everything below exists so that merge is a folder copy + wiring, not a rewrite.

---

## 1. Phase 0 answers (PRD §4.1) — already known, don't re-research

| # | Question | Answer (verified against this repo) |
|---|---|---|
| 1 | Desktop shell | **Electron** (main process in `electron/`, `main.js` registers IPC). NOT Tauri, NOT .NET. |
| 2 | Frontend | **React (JSX, not TS) + Vite + Tailwind**. Screens in `src/screens/`, shared components in `src/components/`. No component library beyond our own `Modal`/`Button`/`Select`/`Input`/`TopBar`/`toast`. |
| 3 | Database | **sql.js** — SQLite compiled to WASM, held in memory, persisted by `saveDb()` writing the whole file. Path resolves via `getDbPath()` → `%APPDATA%\samindra\clients\<key>\samindra.db` (see §3). NOT better-sqlite3, no native driver. |
| 4 | Frontend↔backend | **Electron IPC.** Handlers in `electron/ipc/*.js` registered in `electron/main.js`; renderer calls `window.api.*` exposed by `electron/preload.js`. |
| 5 | Bill settlement code | `services/billing/BillingTransactionService.js` (`completePayment`) + `services/billing/PaymentService.js`; IPC in `electron/ipc/billing.js`. Payment methods live on `payments` rows (`method` text). |
| 6 | Bill void/cancel | Bills can be cancelled post-settlement — the void path is where `reversePosCharge` must hook (§5 below). |
| 7 | Users/roles/login | `users` table + **PIN login** (`PinScreen.jsx`), roles: `owner`, `manager`, `cashier`. Reuse — see §6 for role mapping. |
| 8 | Printing | Thermal: `electron/utils/ticketPrint.js` (hidden BrowserWindow silent print, multi-printer). A4/HTML docs: `electron/utils/docExport.js` `previewHtml` (print-preview window) + `docs:print`/`docs:pdf` IPC. Reuse both, unchanged. |
| 9 | Backup | `backup:create` copies the DB file per-client (`<dbDir>/backups/`). **New tables are included automatically** — it's the same file. |
| 10 | i18n | `src/i18n` resource objects, `en` + `mr` keys. Lodging strings go in as `lodging.*` keys (English now, Marathi later — D-12 stands). |
| 11 | Multi-PC/LAN | **No.** Single PC per client, single process. Delete PRD Mode B (LAN HTTP API) from scope. |
| 12 | Licence flag | License exists (machine-bound activation key). Lodging needs **no license change** — it's gated by a `lodging_enabled` setting flag per client (§4). |

---

## 2. Hard corrections to the PRD

These override the PRD. Everything else in the PRD stands.

- **PRD §4.2 fallback stack ("Tauri 2 + Rust + TypeScript") — REJECTED.** Building in any other stack makes the code unmergeable. The separate project MUST be **Electron + React JSX + Tailwind + sql.js**, mirroring this repo's layout (`src/screens/`, `electron/ipc/`, `services/`, `database/`).
- **PRD §10.2 Mode B (LAN HTTP API) — OUT OF SCOPE.** One PC, one process, Mode A only. No outbox, no HTTP layer, no shared secret. Keep the *status model* (pending/failed/posted/reversed/withdrawn) because genuine errors still produce pending/failed, but there is no network boundary.
- **PRD assumes native SQLite.** Reality: sql.js in-memory. Two consequences:
  - Every lodging write goes through the same `db()` + `saveDb()` path as the rest of the app. Never open the file with another driver while the app runs (sql.js overwrites the file on save).
  - Transactions work normally (BEGIN/COMMIT inside one JS function). Triggers and partial unique indexes work normally — the append-only folio triggers in PRD §5.4 are fine as written.
- **Migrations:** lodging tables are created by adding **one new migration version** in `database/db.js` `runMigrations` (next number in sequence — currently v50+; take whatever is next at merge). NOT standalone `.sql` files. Seed of 13 rooms goes inside the same migration, guarded by `lodging_enabled` so non-Deepali clients skip seeding (tables still created — schema stays identical across clients, data differs).
- **TypeScript:** the PRD's `.ts` signatures are interface docs, not a language requirement. Implementation is plain JS (CommonJS in `electron/`+`services/`, ESM JSX in `src/`), matching this repo.

---

## 3. Multi-client architecture (must not regress)

- DB files live at `%APPDATA%\samindra\clients\<key>\samindra.db`; `client.json` holds `{"active":"<key>"}`. Currently `clients\prince` + `clients\deepali`.
- **Lodging is a per-client feature:** `settings.lodging_enabled` (`'1'`/`'0'`). Deepali = 1, Prince = 0/absent. All lodging nav/routes/IPC UI gates on it. Tables/migration run for everyone (harmless empty tables elsewhere) — this keeps schema parity and migration numbering identical across client branches.
- Per-client backup dirs derive from `path.dirname(dbPath)` — lodging data rides along free.
- **Never copy a DB over another client's file** (existing rule, unchanged).

---

## 4. Data-model adjustments

- **Money boundary.** POS tables store rupees as `REAL`. Lodging stores `paise INTEGER`. Convert ONCE at the seam: `Math.round(bill.total * 100)` inside `postPosCharge`, and paise→rupees only for display. Never let a REAL cross into a `lodging_` table unchecked.
- **`pos_bill_id` idempotency key** = our `bills.id` (integer PK, never reused) — store as TEXT (`'bills:12345'`) to leave room for bar_orders if ever needed. `pos_bill_no` = `bills.bill_number` for display.
- **Timestamps:** keep PRD's `'YYYY-MM-DD'` business dates; for `posted_at`/audit use `datetime('now','localtime')` like every other writer in this app (consistency > ISO-with-offset — correction to PRD §4.2).
- **Sequences:** PRD's `lodging_sequences` table is correct — do NOT reuse POS bill numbering. RCP/INV are lodging's own series.
- **`lodging_users` NOT created** — PRD §2.1: reuse `users` (§6 mapping). Lodging stores `created_by` = user id / display name string, same as existing tables.

---

## 5. The one POS change (§10.3) — full scope, bigger than it looks

The PRD says "one change"; in our codebase it's **one commit but three touchpoints**:

1. **New tender option "Charge to Room"** in the POS pay modal (`PosScreen` payment UI + `BillingTransactionService.completePayment`): writes `payments.method='room'`, `reference='lodging:<posting_id>'`, calls `lodging:postPosCharge` first; bill settles ONLY on `status:'posted'`.
2. **Void hook:** cancelling/voiding a room-charged bill calls `lodging:reversePosCharge`; if the stay is checked out → block the void ("bill is on a closed room folio — ask manager"), per D-8.
3. **Day-close & reports:** `method='room'` must NOT count as cash/UPI collected in `shifts:getStats` / ShiftCashModal / sales summaries — the money arrives on the lodging folio, not the drawer. Audit every place that sums `payments` by method.

That is the ENTIRE POS diff. No orders/KOT/stock/excise/menu/report changes beyond the payment-method accounting above.

**Lodging-side IPC surface** (new file `electron/ipc/lodging.js`, `window.api.lodging`):
`listChargeableStays`, `postPosCharge`, `getPostingStatus`, `retryPosting`, `withdrawPosting`, `reversePosCharge` — signatures exactly as PRD §10.4 (camelCase JS).

---

## 6. Roles — mapping, not new accounts

| Lodging role | Maps to our users |
|---|---|
| Administrator | `owner` |
| Manager | `manager` |
| Reception | `cashier` (scoped to lodging screens) |
| Housekeeping | shared `housekeeping` user (D-10) — new PIN user, HK screens only |
| POS operator | existing cashier — only sees Charge-to-Room dialog |

Permission keys (`lodging.view`, `folio.adjust`, …) live in `lodging_settings` as a JSON matrix editable by Admin, checked in the IPC layer (UI checks are cosmetic).

---

## 7. Devices & other infra

- **Camera:** `navigator.mediaDevices.getUserMedia` in the renderer — works in Electron, no native code.
- **OCR:** **Tesseract.js in the renderer** (Electron can't reach `Windows.Media.Ocr`/WinRT cleanly). Mock `OcrProvider` ships first per PRD §11.2; real engine is a Phase-7 drop-in.
- **Night audit:** runs in `electron/main` (or a renderer interval — decide at build) on app start + at `night_audit_time`; writes through the same `saveDb` path. Idempotent by the unique indexes, run freely.
- **Printing:** thermal receipts → `ticketPrint.js`; A5 reg card / A4 final bill → `docExport.js` `previewHtml` (gives Print/zoom toolbar + real print dialog). No new print code.
- **Fonts:** PRD fonts (Schibsted Grotesk, Instrument Sans, IBM Plex Mono) must be bundled locally — no Google Fonts at runtime (offline rule).

---

## 8. Separate-build rules (what makes merge day boring)

The standalone repo `hotelbardost-lodging/` MUST:

- Mirror layout: `src/screens/lodging/*.jsx`, `src/components/lodging/*`, `electron/ipc/lodging.js`, `electron/preload.js` (own copy exposing `window.api.lodging`), `services/lodging/*Service.js`, `database/lodging-migrations.js` (drop-in migration body).
- Run its own dev harness against a **scratch DB** (a copy of a client DB, or seeded fresh) — never against a live client file.
- Use the same component names/props as `src/components/ui` here (`Modal`, `Button`, `Select`, `Input`, `TopBar`, `EmptyState`, `ConfirmDialog`, `toast`, `format` from date-fns) so screens merge with only import-path edits.
- Keep `docs/lodging/` in ITS repo too (PRD + mockup + DECISIONS.md); merge brings them along.
- Lodging reads POS tables read-only where needed (bill lookup) and writes only `lodging_*` + the two §5 touchpoints.
- **Branch:** build on a `lodging` branch of its own repo; merge lands on `client-upgrade`/`prince-bar` lineage per client gating decision at that time.

---

## 9. Merge-day checklist (the whole "sync both software" story)

1. Copy `src/screens/lodging/`, `src/components/lodging/`, `services/lodging/`, `electron/ipc/lodging.js`, `database/lodging-migrations.js` into this repo.
2. Register `registerLodgingHandlers()` in `electron/main.js`; merge `window.api.lodging` block into `preload.js`.
3. Add the migration call inside `runMigrations` at the next version.
4. Add `/lodging/*` routes + sidebar group in `App.jsx`/`Sidebar`, gated on `lodging_enabled`.
5. Land the §5 POS commit (Charge to Room tender + void hook + day-close accounting).
6. Enable `lodging_enabled` on Deepali's client DB; seed rooms; verify §15.1 invariants on her real data.
7. Rebuild installer; Prince build unaffected (flag off).

Estimated merge effort: **half a day** if §8 was followed; weeks if it wasn't.

---

## 10. Open decisions to take to the owner (from PRD §16)

D-1 room numbers/rates (13 rooms, mockup values until confirmed) · D-2 ID image retention · D-3 exception checkout policy · D-6 GST slab on room rent (5% placeholder — accountant confirms) · D-7 receipt/invoice series format · D-10 housekeeping login · D-12 Marathi in v1.

Everything else in the PRD is approved as written.

---

## 11. Verified codebase facts (checked 6 Oct 2026) — answers the PRD's open checks

- **D-16 `users.role` — CHECK constraint exists.** `database/schema.js`:
  `role TEXT NOT NULL DEFAULT 'cashier' CHECK(role IN ('owner','manager','cashier','kitchen','bar'))`.
  A `housekeeping` role **cannot** be inserted without rebuilding `users` (a POS schema change).
  **→ PRD's D-16 fallback is mandatory: shared HK login is a `cashier` user flagged `lodging_hk_only` in `lodging_settings`.**
- **D-18 `saveDb()` is debounced — use `flushDbNow()`.** `database/db.js` ~L1895–1936: `saveDb()` only marks the DB dirty and schedules a flush (`FLUSH_DEBOUNCE_MS = 1500`, `FLUSH_MAX_STALE_MS = 15000`). A crash inside that window loses a just-committed payment/receipt (would fail PRD T-43). `flushDbNow()` is exported, synchronous, and **already atomic** (writes `dbPath.tmp` then renames). **→ Lodging services call `flushDbNow()` after every money/status commit, not `saveDb()`.** No POS change needed — atomic write already implemented.
- **§11.1 camera permission — no handler exists.** `electron/` has no `setPermissionRequestHandler`/`setPermissionCheckHandler`/`mediaDevices` code. Default Electron permission behaviour applies today. If `getUserMedia` fails on the installed Electron version, add an explicit `media`-allowed handler in `main.js` (merge step 2). Not a blocker.
- **`PRAGMA foreign_keys` is ON** (`db.js` sets it after load/restore) — PRD §4.3.4's "enforce references in service layer" fallback isn't needed; FKs are live.
- **`payments` has no CHECK on `method`** — `method='room'` inserts cleanly; no schema change needed for the tender.
- **Bill void exists**: `bills.is_voided` column (added by `phase1_foundation_migrations.js`); the void path is the `reversePosCharge` hook point (PRD §10.3.2).
