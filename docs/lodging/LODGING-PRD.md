# HotelBarDost Lodging — Master PRD
### Lodging Management Module for Hotel Deepali (13 rooms)

| | |
|---|---|
| **Document** | Master Product Requirements Document (build spec) |
| **Version** | **1.1** · 6 Oct 2026 — stack & architecture addendum merged in (see changelog) |
| **Product** | HotelBarDost — Lodging module |
| **First customer** | Hotel Deepali (13 rooms + existing HotelBarDost restaurant/bar POS) |
| **Platform** | Windows desktop · **Electron + React (JSX) + Vite + Tailwind + sql.js**, same as `hotelbardost-app` |
| **Build location** | Separate project `c:\Projects\Hotel bar dost\hotelbardost-lodging\` (branch `lodging`), merged into `hotelbardost-app` as a module (§19) |
| **Companion file** | `hotel-deepali-lodging-mockup.html` — the clickable UI prototype (open in Chrome/Edge) |
| **Audience** | The AI coding agent (Windsurf) and any developer building this module |

### Changelog

| Version | Change |
|---|---|
| 1.0 | First full PRD (stack-agnostic). |
| 1.1 | Merged the Stack & Architecture Addendum: Electron/sql.js stack, Phase 0 answers, multi-client gating, role mapping, POS change scope (3 touchpoints), merge-day checklist. Added fixes found while reviewing it: posting and bill settlement in **one transaction in the main process**; `saveDb()` after every lodging commit; room seeding moved **out of the migration** (it runs when lodging is enabled); Tesseract.js language data **bundled locally**; Electron camera permission handler; paise conversion tolerance; `housekeeping` role constraint check. This file now replaces the separate addendum. |

---

## 0. Read this first (instructions for the coding agent)

### 0.1 How to use the two files

1. **This PRD is the source of truth for behaviour**: stack, data, rules, validations, permissions, integration, and what "done" means.
2. **The mockup is the source of truth for look and layout**: screen structure, components, colours, spacing, copy, empty/error states.
3. If the two disagree: **PRD wins on logic, mockup wins on visuals.** Note every conflict in `docs/lodging/DECISIONS.md` instead of silently picking one.
4. The mockup's JavaScript contains working reference logic. Read these functions before writing the equivalent service code:
   - `roomState()`, `hkInfo()`, `sellable()` → room status derivation (§6.1)
   - `roomConflicts()`, `overlaps()` → availability (§7.3)
   - `nightDates()`, `folio()`, `totals()` → folio ledger and balance (§7.4–7.6)
   - `ciValidate()` → check-in validation (§9.B)
   - `commitPosting()`, `A.psPost` → POS posting idempotency (§10)
   - `doCheckout()`, `settlePanel()` → checkout rules (§7.9)
   - `qa()` → invariants that must always hold (§15.1)
5. **Do not build** anything inside the mockup's dashed amber "Prototype" boxes (scenario switches, "simulate failure" toggles), the role switcher in the top bar, the fake title bar, or the "Design system" / "Screen index & handoff" pages. They exist only for the client review.
6. The `.ts`-style signatures in this PRD are **interface documentation only**. Implementation is plain JavaScript: CommonJS in `electron/` and `services/`, ESM JSX in `src/` (§4).

### 0.2 Hard boundaries

- **Stack is fixed:** Electron + React JSX + Vite + Tailwind + sql.js, mirroring `hotelbardost-app`'s layout. Any other stack makes the code unmergeable (§4).
- **Do not change the existing HotelBarDost POS** code, schema, migrations, IPC, licensing, stock, excise, KOT or billing services, **except** the approved "Charge to Room" commit in §10.3 (three touchpoints, one commit, done at merge time).
- Lodging data lives in **its own tables** (prefix `lodging_`), created by **one lodging migration** (§4.5). Never alter POS tables. Read POS tables (`bills`, `bill_items`, `users`, `settings`) read-only.
- Never run the dev harness against a live client database. Use a scratch copy (§4.7).
- Do not claim that OCR authenticates an ID or verifies a person. Do not store full Aadhaar numbers (§11).
- Never delete or edit a money record. The folio is an **append-only ledger**; corrections are new lines (§7.5).
- Don't invent statutory forms, legal retention periods or compliance claims. Where the law or the accountant decides, make it a setting and leave a `TODO(decision)` comment.

### 0.3 Build in phases, not in one pass

Follow the phase plan in §14. Phase 0 (recon) is **already done** — its answers are in §4.1. Finish a phase, run its acceptance checks, commit, then move on. Each phase must leave the app runnable.

### 0.4 First prompt to paste into Windsurf

> Read `docs/lodging/LODGING-PRD.md` fully (v1.1), then open `docs/lodging/hotel-deepali-lodging-mockup.html` in a browser and click through every screen. Phase 0 is already answered in §4.1, so don't re-research it. Start **Phase 1 only** (§14) in this repo (`hotelbardost-lodging`, branch `lodging`): set up the Electron + React JSX + Vite + Tailwind + sql.js harness mirroring `hotelbardost-app`'s layout (§4.6), add the lodging migration body in `database/lodging-migrations.js`, the services skeleton, design tokens and base components. Run against a scratch DB copy only. When done, list what you built, how to run it, and any conflicts you found between the PRD and the codebase.

---

## 1. Product summary

Hotel Deepali runs its restaurant and bar on HotelBarDost POS. It has **13 rooms** and wants to manage them in the same software instead of a register book.

The Lodging module lets reception:

- see **which rooms are free right now** (room board),
- **check in** walk-ins and reservations quickly, capturing the guest's ID with a webcam and OCR-assisted form filling,
- keep a **guest folio**: one running ledger of room rent, taxes, restaurant/bar bills charged to the room, extras, payments, adjustments and refunds,
- let the **POS charge a restaurant/bar bill to a room** without creating a second sale,
- **take payments** and **check out** with a correct final bill,
- run **housekeeping** (dirty → cleaning → ready, out of service),
- take **phone/counter reservations**,
- see **reports**, manage **rooms, tariffs, staff permissions, printing**, and review an **audit trail**.

### 1.1 The two questions the product must answer instantly

1. **Which rooms can I sell right now?** → Room board (Screen 02) and dashboard KPI.
2. **What does this guest owe right now?** → Folio balance box (Screen 13), always visible, always correct.

If a design or engineering choice makes either answer slower or less certain, it is the wrong choice.

### 1.2 Goals (measurable)

| Goal | Target |
|---|---|
| Walk-in check-in, returning guest, ID by camera | ≤ 90 seconds |
| Walk-in check-in, new guest, manual ID entry | ≤ 3 minutes |
| Checkout of a settled folio | ≤ 30 seconds |
| Room board load | < 300 ms on a 4 GB RAM reception PC |
| Folio totals vs sum of rows | Always equal (enforced by tests) |
| Duplicate restaurant charges | Impossible (enforced by DB constraint) |
| Works without internet | 100% of features |

### 1.3 Non-goals (this release)

- Online booking channels / OTAs (Booking.com, MakeMyTrip, Goibibo) and channel manager.
- Guest-facing app, online payments, payment gateway integration.
- SMS/WhatsApp confirmations (design leaves room; not built).
- Multi-property, rate plans/seasons, dynamic pricing.
- Replacing any POS function (orders, KOT, menu, stock, excise, POS billing).
- Aadhaar authentication / eKYC / DigiLocker.
- Statutory police/FRRO forms (Form C etc.) — see open decisions.
- Room moves mid-stay (designed as open decision; v1 workaround: check out and check in again).

---

## 2. Users, roles and permissions

### 2.1 Roles

Lodging **reuses the POS `users` table and PIN login** (`PinScreen.jsx`). No `lodging_users` table.

| Lodging role | Maps to POS users | Notes |
|---|---|---|
| **Administrator** | `owner` | All permissions; edits the permission matrix |
| **Manager** | `manager` | |
| **Reception** | `cashier` | Lodging screens per matrix. See D-17 if restaurant cashiers and reception are different people. |
| **Housekeeping** | new shared PIN user with role `housekeeping` (D-10) | Housekeeping screens only. **Check first** whether `users.role` has a CHECK constraint or the app validates roles; if adding `housekeeping` needs a POS schema change, fall back to a `cashier` user flagged `lodging_hk_only` in `lodging_settings` instead (D-16). |
| **POS operator** | existing cashier | Only sees the Charge to Room dialog inside POS |

`created_by` / `confirmed_by` columns store the user's id and display name string, the same way existing POS tables do.

### 2.2 Permission matrix (default)

`✔` allowed · `—` not allowed. The matrix is stored as JSON in `lodging_settings` (key `permissions`), editable by Administrator except their own row, and **checked in the IPC layer** (UI checks are cosmetic). Every change is audited.

| Permission key | Description | Reception | Manager | Admin | Housekeeping |
|---|---|:-:|:-:|:-:|:-:|
| `lodging.view` | View room board, dashboard, stays | ✔ | ✔ | ✔ | ✔ (rooms + HK only) |
| `stay.checkin` | Check in | ✔ | ✔ | ✔ | — |
| `stay.checkout` | Check out (settled folio) | ✔ | ✔ | ✔ | — |
| `stay.checkout_exception` | Check out with unpaid balance / unresolved posting | — | ✔ | ✔ | — |
| `stay.edit_dates` | Change expected departure | ✔ | ✔ | ✔ | — |
| `folio.payment` | Record payment / advance | ✔ | ✔ | ✔ | — |
| `folio.refund` | Record refund of credit | ✔ | ✔ | ✔ | — |
| `folio.extra` | Add extra charge | ✔ | ✔ | ✔ | — |
| `folio.adjust` | Discounts / adjustments | — | ✔ | ✔ | — |
| `folio.rate_override` | Check in at non-base rate | ✔ (reason required) | ✔ | ✔ | — |
| `pos.charge_to_room` | Post a POS bill to a room | ✔ | ✔ | ✔ | — (POS operator: ✔) |
| `pos.reverse` | Reverse a posted restaurant charge | — | ✔ | ✔ | — |
| `reservation.manage` | Create/edit/cancel/no-show | ✔ | ✔ | ✔ | — |
| `guest.view_contact_all` | See contact details of guests not in house | — | ✔ | ✔ | — |
| `guest.view_id_image` | View stored ID image (reason required, audited) | — | ✔ | ✔ | — |
| `hk.update` | Update housekeeping status/checklist | ✔ | ✔ | ✔ | ✔ |
| `hk.out_of_service` | Take a room out of / back into service | ✔ | ✔ | ✔ | — |
| `reports.view` | Reports | — | ✔ | ✔ | — |
| `audit.view` | Audit trail | — | ✔ | ✔ | — |
| `settings.rooms_tariffs` | Rooms, types, rates, tax | — | ✔ | ✔ | — |
| `settings.staff` | Staff and permissions | — | — | ✔ | — |
| `settings.property_print` | Property details, printing, devices, ID retention | — | ✔ | ✔ | — |

**UI rule:** a control the user can't use is shown **disabled with a lock icon and "Manager only"**, not hidden (mockup: `.btn.locked`). Clicking it explains who can do it.

---

## 3. Glossary

| Term | Meaning |
|---|---|
| **Room** | One of the 13 sellable rooms. Has a number (e.g. `204`), floor, type. |
| **Room type** | Standard (Non-AC), Deluxe AC, Family Suite. Holds base rate and max occupancy. |
| **Stay** | One guest party occupying one room from check-in to checkout. Code `S-1047`. |
| **Lead guest** | The registered person responsible for the stay. One lead guest per stay. |
| **Occupant** | Other people in the room (companions). |
| **Reservation** | A future booking (phone/counter). Code `R-2215`. Becomes a stay at check-in. |
| **Folio** | The ledger of one stay. Every money event is one **folio line**. |
| **Balance** | Sum of all folio lines. Positive = guest owes. Negative = guest in credit. |
| **Night** | A calendar date the guest sleeps in the room. Night of 4 Oct = 4 Oct afternoon to 5 Oct morning. |
| **Business date** | The hotel's current operational date (IST calendar date). |
| **Night posting** | Adding the room-rent line (+ tax line) for one night to a folio. |
| **POS bill** | A finalised restaurant/bar bill in HotelBarDost POS, e.g. `HBD-R-24858`. |
| **Posting** | The act of charging one POS bill to one stay's folio. Has a status. |
| **Idempotency key** | Unique ID of the POS bill. A bill can create at most one posting, ever. |
| **Occupancy status** | Vacant / Occupied / Due out today / Arriving today / Out of service. Derived. |
| **Housekeeping status** | Dirty / Cleaning / Clean-ready / Out of service. Stored. Independent of occupancy. |
| **Sellable** | Vacant **and** Clean-ready. Only sellable rooms can be checked into. |

---

## 4. Architecture

### 4.1 Phase 0 answers (verified against `hotelbardost-app`)

| # | Question | Answer |
|---|---|---|
| 1 | Desktop shell | **Electron**. Main process in `electron/`; `electron/main.js` registers IPC. |
| 2 | Frontend | **React (JSX, not TS) + Vite + Tailwind**. Screens in `src/screens/`, shared UI in `src/components/` (`Modal`, `Button`, `Select`, `Input`, `TopBar`, `EmptyState`, `ConfirmDialog`, `toast`). Dates via `date-fns` `format`. |
| 3 | Database | **sql.js** (SQLite compiled to WASM), held in memory, persisted by `saveDb()` writing the whole file. Path via `getDbPath()` → `%APPDATA%\samindra\clients\<key>\samindra.db`. No native driver. |
| 4 | Frontend ↔ backend | **Electron IPC**. Handlers in `electron/ipc/*.js`, registered in `electron/main.js`; renderer calls `window.api.*` from `electron/preload.js`. |
| 5 | Bill settlement | `services/billing/BillingTransactionService.js` (`completePayment`) + `services/billing/PaymentService.js`; IPC in `electron/ipc/billing.js`. Payment method stored on `payments.method` (text). |
| 6 | Bill void/cancel | Bills can be cancelled after settlement. That void path is where `reversePosCharge` hooks in (§10.3). |
| 7 | Users / login | `users` table + PIN login; roles `owner`, `manager`, `cashier`. Reused (§2.1). |
| 8 | Printing | Thermal: `electron/utils/ticketPrint.js` (hidden BrowserWindow silent print, multi-printer). A4/HTML: `electron/utils/docExport.js` `previewHtml` + `docs:print` / `docs:pdf` IPC. Reused unchanged. |
| 9 | Backup | `backup:create` copies the DB file to `<dbDir>/backups/`. Lodging tables are in the same file, so they are included automatically. |
| 10 | i18n | `src/i18n` resource objects with `en` + `mr`. Lodging strings use `lodging.*` keys; English now, Marathi later (D-12). |
| 11 | Multi-PC / LAN | **No.** One PC, one process per client. LAN mode is out of scope. |
| 12 | Licence | Machine-bound activation key exists. Lodging needs **no licence change**; it's gated per client by `settings.lodging_enabled` (§4.4). |

### 4.2 Target architecture

```
┌──────────────────────────── hotelbardost-app (Electron) ────────────────────────────┐
│                                                                                      │
│  RENDERER (React JSX)                                                                │
│  ├ POS screens (existing)  ── Charge to Room dialog (shared lodging component)       │
│  └ src/screens/lodging/*   ── window.api.lodging.*                                   │
│                     │ IPC                                                            │
│  MAIN PROCESS                                                                        │
│  ├ electron/ipc/billing.js  → BillingTransactionService.completePayment              │
│  │                              └─ calls LodgingPostingService.post() IN THE SAME    │
│  │                                 TRANSACTION when method = 'room'  (§10.3)         │
│  ├ electron/ipc/lodging.js  → services/lodging/*Service.js                           │
│  ├ NightAuditJob (main-process timer + on app start)                                 │
│  └ db() ── sql.js in-memory DB ── saveDb() ──▶ samindra.db (per client)              │
│                                   tables: POS tables + lodging_* tables              │
└──────────────────────────────────────────────────────────────────────────────────────┘
```

**Rules**

- **All lodging domain logic runs in the main process**, in `services/lodging/`, behind IPC. React components never compute balances or statuses on their own; they call `window.api.lodging.*` and render the result. (Shared pure helpers in `domain/` may be imported on both sides for formatting and instant UI feedback, but the main process is authoritative.)
- Every write that touches money or status is **one transaction** (`BEGIN … COMMIT` in one JS function, `ROLLBACK` on any error), including its audit-log row.
- **Money:** lodging stores integer **paise**. POS tables store rupees as `REAL`. Convert once, at the POS seam (§10.4). Never let a `REAL` into a `lodging_` table.
- **Dates:** business dates `TEXT 'YYYY-MM-DD'` (local). Timestamps (`posted_at`, `created_at`, audit `at`) use `datetime('now','localtime')` like every other writer in the app.
- **IDs:** integer primary keys; human codes (`S-1047`, `R-2215`, `G-0313`, `RCP-…`, `INV/…`) from `lodging_sequences`. Never reuse POS bill numbering.
- **Concurrency:** single process, so no cross-process races, but keep the DB constraints (§5) as the final guard and keep IPC handlers non-reentrant for the same stay (simple per-stay promise lock).
- **Offline:** no network calls at runtime. Fonts and OCR language data bundled locally.

### 4.3 sql.js rules (important)

sql.js keeps the whole database in memory and `saveDb()` writes the entire file. That changes how lodging must write:

1. Every lodging write goes through the app's existing `db()` and `saveDb()`. Never open `samindra.db` with another driver while the app runs; sql.js would overwrite those changes on its next save.
2. **Call `saveDb()` immediately after every lodging transaction that touches money or status** (check-in, payment, posting, checkout, reversal, refund, adjustment). Check how the existing app calls `saveDb()`. If it is debounced or only on interval/exit, lodging must still force a synchronous save after its commits; a crash between commit and save would otherwise lose a payment that was already handed a receipt. Record what you find in `DECISIONS.md`.
3. `saveDb()` should write to a temp file and rename (atomic replace) so a power cut mid-write can't corrupt the file. If the existing implementation doesn't, raise it as a decision; don't change POS code in this project.
4. Triggers, CHECK constraints and partial unique indexes work in sql.js exactly as in SQLite. The append-only triggers in §5.4 are fine as written. Turn on `PRAGMA foreign_keys = ON` for the connection if the app does; if it doesn't, enforce references in the service layer and note it.
5. Large folios are small for SQLite. Performance is not a concern at 13 rooms, but avoid re-serialising the DB more than once per user action.

### 4.4 Multi-client gating (must not regress)

- DB files live at `%APPDATA%\samindra\clients\<key>\samindra.db`; `client.json` holds `{"active":"<key>"}`. Current clients: `prince`, `deepali`.
- Lodging is a **per-client feature**: `settings.lodging_enabled` (`'1'` / `'0'`). Deepali = `1`; Prince = `0`/absent.
- All lodging nav, routes, IPC handlers and the POS "Charge to Room" tender check the flag. IPC handlers return `{status:'rejected', code:'LODGING_DISABLED'}` when it's off.
- The lodging **migration runs for every client** (empty tables elsewhere are harmless), so schema and migration numbers stay identical across client builds. Data differs; schema doesn't.
- Per-client backups derive from `path.dirname(dbPath)`, so lodging data is backed up for free.
- **Never copy a DB over another client's file.**

### 4.5 Migration and seeding

- Lodging tables are created by **one new migration version** inside `database/db.js` `runMigrations` — the next number in sequence at merge time (currently v50+). In the separate project, the migration body lives in `database/lodging-migrations.js` as an exported function `applyLodgingMigration(db)`, so merge is one call.
- The migration creates **schema only** (§5) and inserts default `lodging_settings` rows (times, retention `none`, permission matrix) and the placeholder tax rule.
- **Room seeding is not in the migration.** At migration time on Deepali's DB, `lodging_enabled` may not be set yet (merge-day step 6 sets it afterwards), so a seed guarded by the flag would silently skip. Instead:
  - `LodgingSetupService.enable(clientConfig)` sets `lodging_enabled='1'` and, **only if `lodging_rooms` is empty**, seeds room types and the 13 rooms (§5.9). Idempotent.
  - Exposed to the Administrator as **Settings → Lodging → Enable lodging for this property** (first-run screen showing the rooms that will be created, editable before confirm).
- `lodging_users` is **not** created (§2.1).
- The SQL in §5 is SQLite syntax and runs as-is in sql.js.

### 4.6 Separate-project layout (mirror `hotelbardost-app` exactly)

```
hotelbardost-lodging/                  (branch: lodging)
  electron/
    main.js                            dev harness only (not merged)
    preload.js                         own copy exposing window.api.lodging (block merged into app's preload)
    ipc/lodging.js                     registerLodgingHandlers(ipcMain)
    jobs/nightAudit.js                 started from main
  services/lodging/
    RoomService.js  StayService.js  FolioService.js  ReservationService.js
    PostingService.js  HousekeepingService.js  AuditService.js  PermissionService.js
    ReportService.js  SetupService.js  SequenceService.js
  database/
    lodging-migrations.js              applyLodgingMigration(db)
    dev-db.js                          dev only: loads a scratch DB copy via sql.js (not merged)
  src/
    screens/lodging/*.jsx              one file per screen group
    components/lodging/*               KeyTag, RoomCard, BalanceBox, FolioTable, StatusPill, CameraPanel, …
    lodging/domain/*.js                pure helpers shared by UI and services (money, dates, roomState…)
    i18n/lodging.en.js  lodging.mr.js
    styles/lodging-tokens.css          from the mockup :root
  assets/fonts/                        Schibsted Grotesk, Instrument Sans, IBM Plex Mono (woff2)
  assets/tessdata/                     eng.traineddata (Phase 7)
  docs/lodging/                        LODGING-PRD.md, mockup, DECISIONS.md, ARCHITECTURE-NOTES.md
  tests/
```

- Use the **same component names and props** as `hotelbardost-app/src/components/ui` (`Modal`, `Button`, `Select`, `Input`, `TopBar`, `EmptyState`, `ConfirmDialog`, `toast`) so screens merge with only import-path edits. In the harness, copy those components in unchanged; don't fork their APIs.
- Lodging-specific components (key tag, room card, balance box, folio table) live in `src/components/lodging/` and use Tailwind with the lodging tokens mapped into `tailwind.config` `theme.extend` (colours, fonts, radius) — no separate CSS framework.

### 4.7 Dev harness and test data

- Run against a **scratch DB**: a copy of a client DB placed in the project's `dev-data/` (git-ignored), or a fresh DB with the app's migrations applied. Never point at `%APPDATA%\samindra\clients\…` live files.
- POS bill lookup and Charge-to-Room tests need real `bills` / `bill_items` / `payments` rows. Use a copy of a client DB with bill history.
- A `seedDemo()` dev command recreates the mockup's guests, stays, reservations and postings (§5.9) for side-by-side visual comparison.

---

## 5. Data model

SQLite syntax, runs as-is in sql.js inside `applyLodgingMigration(db)` (§4.5). All tables prefixed `lodging_`. All tables have `created_at TEXT DEFAULT (datetime('now','localtime'))` and `created_by` (user id/name string from POS `users`) unless noted.

### 5.1 Configuration

```sql
CREATE TABLE lodging_room_types (
  id              TEXT PRIMARY KEY,            -- 'STD','DLX','STE'
  name            TEXT NOT NULL,               -- 'Deluxe AC'
  description     TEXT,                        -- 'Deluxe · AC'
  bed_config      TEXT,                        -- 'Queen bed'
  max_occupancy   INTEGER NOT NULL CHECK (max_occupancy BETWEEN 1 AND 10),
  base_rate_paise INTEGER NOT NULL CHECK (base_rate_paise > 0),
  active          INTEGER NOT NULL DEFAULT 1,
  sort_order      INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE lodging_rooms (
  id              INTEGER PRIMARY KEY,
  number          TEXT NOT NULL UNIQUE,        -- '204'
  floor           INTEGER NOT NULL,
  room_type_id    TEXT NOT NULL REFERENCES lodging_room_types(id),
  hk_status       TEXT NOT NULL DEFAULT 'ready'
                  CHECK (hk_status IN ('dirty','cleaning','ready','oos')),
  hk_assigned_to  TEXT,                        -- staff name/id while cleaning
  hk_since        TEXT,                        -- timestamp of last hk_status change
  oos_reason      TEXT,                        -- required when hk_status='oos'
  note            TEXT,                        -- staff-visible room note
  active          INTEGER NOT NULL DEFAULT 1,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  version         INTEGER NOT NULL DEFAULT 0,
  CHECK (hk_status <> 'oos' OR oos_reason IS NOT NULL)
);

CREATE TABLE lodging_tax_rules (               -- slab-based so the rule can change without code
  id              INTEGER PRIMARY KEY,
  applies_to      TEXT NOT NULL DEFAULT 'room_rent',
  min_rate_paise  INTEGER NOT NULL DEFAULT 0,  -- nightly tariff from (inclusive)
  max_rate_paise  INTEGER,                     -- to (inclusive), NULL = no upper bound
  rate_bp         INTEGER NOT NULL,            -- basis points: 500 = 5.00%
  label           TEXT NOT NULL,               -- 'GST 5%'
  effective_from  TEXT NOT NULL                -- 'YYYY-MM-DD'
);

CREATE TABLE lodging_settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
-- keys: property (name, address, gstin, phone, state), check_in_time '12:00', checkout_time '11:00',
-- overstay_grace_minutes 60, id_image_retention ('none'|'until_checkout'|'days:N'),
-- print (reg_card_auto, receipt_thermal, final_bill_a4, footer_text), date_format, night_audit_time '00:05'

CREATE TABLE lodging_sequences (               -- human-readable numbering
  name TEXT PRIMARY KEY,                       -- 'stay','reservation','guest','receipt','invoice:2026-27'
  next_value INTEGER NOT NULL
);
```

### 5.2 Guests and identity

```sql
CREATE TABLE lodging_guests (
  id              INTEGER PRIMARY KEY,
  code            TEXT NOT NULL UNIQUE,        -- 'G-0313'
  full_name       TEXT NOT NULL,
  mobile          TEXT NOT NULL,               -- normalised: 10 digits, no spaces
  email           TEXT,
  address         TEXT,
  city            TEXT,
  nationality     TEXT NOT NULL DEFAULT 'Indian',
  passport_no     TEXT,                        -- foreign nationals only
  company         TEXT,                        -- for invoice in company name
  company_gstin   TEXT,
  emergency_contact TEXT,
  updated_at      TEXT
);
CREATE INDEX ix_lodging_guests_mobile ON lodging_guests(mobile);
CREATE INDEX ix_lodging_guests_name   ON lodging_guests(full_name COLLATE NOCASE);

CREATE TABLE lodging_id_documents (
  id               INTEGER PRIMARY KEY,
  guest_id         INTEGER NOT NULL REFERENCES lodging_guests(id),
  stay_id          INTEGER REFERENCES lodging_stays(id),
  doc_type         TEXT NOT NULL CHECK (doc_type IN ('aadhaar','driving_licence','passport','voter_id','other')),
  number_last4     TEXT NOT NULL,              -- only the last 4 characters are stored in clear
  number_cipher    BLOB,                       -- full number, encrypted; ALWAYS NULL for Aadhaar
  capture_method   TEXT NOT NULL CHECK (capture_method IN ('camera','upload','manual')),
  ocr_used         INTEGER NOT NULL DEFAULT 0,
  fields_corrected TEXT,                       -- JSON list of field names staff changed after OCR
  confirmed_by     TEXT NOT NULL,              -- staff who ticked "I compared these details"
  confirmed_at     TEXT NOT NULL,
  image_path       TEXT,                       -- encrypted file path; NULL when not kept
  image_delete_after TEXT                      -- timestamp; NULL when no image
);
```

### 5.3 Stays and occupants

```sql
CREATE TABLE lodging_stays (
  id                   INTEGER PRIMARY KEY,
  code                 TEXT NOT NULL UNIQUE,   -- 'S-1047'
  room_id              INTEGER NOT NULL REFERENCES lodging_rooms(id),
  guest_id             INTEGER NOT NULL REFERENCES lodging_guests(id),
  reservation_id       INTEGER REFERENCES lodging_reservations(id),
  status               TEXT NOT NULL CHECK (status IN ('in_house','checked_out')),
  arrival_date         TEXT NOT NULL,          -- business date of check-in
  arrival_at           TEXT NOT NULL,          -- timestamp
  expected_departure   TEXT NOT NULL,          -- 'YYYY-MM-DD', > arrival_date
  checked_out_at       TEXT,
  adults               INTEGER NOT NULL CHECK (adults >= 1),
  children             INTEGER NOT NULL DEFAULT 0 CHECK (children >= 0),
  rate_paise           INTEGER NOT NULL CHECK (rate_paise > 0),
  rate_override_reason TEXT,                   -- required when rate ≠ type base rate at check-in
  tax_rate_bp          INTEGER NOT NULL,       -- snapshot at check-in
  tax_label            TEXT NOT NULL,
  source               TEXT NOT NULL,          -- 'walk_in' | 'reservation' | 'phone' …
  purpose              TEXT,
  notes                TEXT,
  invoice_no           TEXT UNIQUE,            -- assigned at checkout
  checkout_exception   TEXT,                   -- manager reason when checked out with open items
  version              INTEGER NOT NULL DEFAULT 0,
  CHECK (expected_departure > arrival_date),
  CHECK (status <> 'checked_out' OR checked_out_at IS NOT NULL)
);
-- THE key guard: a room can hold only one in-house stay
CREATE UNIQUE INDEX ux_lodging_stay_room_inhouse  ON lodging_stays(room_id)  WHERE status = 'in_house';
-- A lead guest can hold only one in-house stay (mockup rule; see decision D-11 to relax for group bookings)
CREATE UNIQUE INDEX ux_lodging_stay_guest_inhouse ON lodging_stays(guest_id) WHERE status = 'in_house';

CREATE TABLE lodging_stay_occupants (
  id        INTEGER PRIMARY KEY,
  stay_id   INTEGER NOT NULL REFERENCES lodging_stays(id),
  full_name TEXT NOT NULL,
  relation  TEXT,
  age       INTEGER
);
```

### 5.4 Folio (append-only ledger)

```sql
CREATE TABLE lodging_folio_lines (
  id               INTEGER PRIMARY KEY,
  stay_id          INTEGER NOT NULL REFERENCES lodging_stays(id),
  line_type        TEXT NOT NULL CHECK (line_type IN
                   ('room','room_tax','pos','extra','adjustment','payment','refund','reversal')),
  business_date    TEXT NOT NULL,              -- night date for room/room_tax; event date otherwise
  posted_at        TEXT NOT NULL,              -- timestamp
  description      TEXT NOT NULL,
  amount_paise     INTEGER NOT NULL,           -- signed: charges > 0, credits < 0
  ref              TEXT,                       -- RN-204-1004, HBD-R-24858, RCP-5541, ADJ-…
  reverses_line_id INTEGER REFERENCES lodging_folio_lines(id),
  pos_posting_id   INTEGER REFERENCES lodging_pos_postings(id),
  payment_method   TEXT,                       -- cash | upi | card | bank_transfer
  payment_ref      TEXT,
  receipt_no       TEXT UNIQUE,
  is_advance       INTEGER NOT NULL DEFAULT 0,
  reason           TEXT,                       -- required for adjustment, reversal
  created_by       TEXT NOT NULL,
  created_role     TEXT NOT NULL,
  CHECK (amount_paise <> 0),
  CHECK (line_type NOT IN ('room','room_tax','pos','extra','refund') OR amount_paise > 0),
  CHECK (line_type NOT IN ('payment','adjustment') OR amount_paise < 0),
  CHECK (line_type <> 'reversal' OR (reverses_line_id IS NOT NULL AND reason IS NOT NULL)),
  CHECK (line_type <> 'adjustment' OR reason IS NOT NULL),
  CHECK (line_type <> 'payment' OR payment_method IS NOT NULL)
);
CREATE INDEX ix_lodging_folio_stay ON lodging_folio_lines(stay_id, posted_at);
-- one room-rent line per stay per night (night audit can never double-post)
CREATE UNIQUE INDEX ux_lodging_folio_night    ON lodging_folio_lines(stay_id, business_date) WHERE line_type = 'room';
CREATE UNIQUE INDEX ux_lodging_folio_nighttax ON lodging_folio_lines(stay_id, business_date) WHERE line_type = 'room_tax';
-- a line can be reversed once
CREATE UNIQUE INDEX ux_lodging_folio_reversal ON lodging_folio_lines(reverses_line_id) WHERE line_type = 'reversal';
-- a POS posting creates at most one 'pos' line
CREATE UNIQUE INDEX ux_lodging_folio_pos      ON lodging_folio_lines(pos_posting_id) WHERE line_type = 'pos';

-- Append-only enforcement
CREATE TRIGGER trg_lodging_folio_no_update BEFORE UPDATE ON lodging_folio_lines
BEGIN SELECT RAISE(ABORT, 'folio lines are append-only'); END;
CREATE TRIGGER trg_lodging_folio_no_delete BEFORE DELETE ON lodging_folio_lines
BEGIN SELECT RAISE(ABORT, 'folio lines are append-only'); END;
-- Closed folio guard: no new lines after checkout except manager reversal/refund via service (checked in service)
```

"Reversed" is **derived**: a line is reversed if a `reversal` line points to it. Never store a flag.

### 5.5 POS postings

```sql
CREATE TABLE lodging_pos_postings (
  id              INTEGER PRIMARY KEY,
  pos_bill_id     TEXT NOT NULL UNIQUE,        -- IDEMPOTENCY KEY: the POS's own bill primary key
  pos_bill_no     TEXT NOT NULL,               -- 'HBD-R-24858' (display)
  outlet          TEXT NOT NULL,               -- 'Restaurant' | 'Bar'
  location        TEXT,                        -- 'Table 6', 'Counter 2', 'Room service'
  kot_ref         TEXT,
  bill_at         TEXT NOT NULL,
  subtotal_paise  INTEGER NOT NULL,
  tax_paise       INTEGER NOT NULL,
  total_paise     INTEGER NOT NULL CHECK (total_paise > 0),
  items_json      TEXT NOT NULL,               -- read-only snapshot for display: [{name,qty,rate_paise}]
  stay_id         INTEGER NOT NULL REFERENCES lodging_stays(id),
  room_id         INTEGER NOT NULL REFERENCES lodging_rooms(id),
  status          TEXT NOT NULL CHECK (status IN ('pending','posted','failed','reversed','withdrawn')),
  attempts        INTEGER NOT NULL DEFAULT 1,
  last_error      TEXT,
  requested_by    TEXT NOT NULL,               -- POS operator
  guest_confirmed INTEGER NOT NULL DEFAULT 0,  -- operator ticked "guest confirmed room and name"
  requested_at    TEXT NOT NULL,
  posted_at       TEXT,
  folio_line_id   INTEGER REFERENCES lodging_folio_lines(id)
);
CREATE INDEX ix_lodging_postings_status ON lodging_pos_postings(status);
```

### 5.6 Reservations

```sql
CREATE TABLE lodging_reservations (
  id              INTEGER PRIMARY KEY,
  code            TEXT NOT NULL UNIQUE,        -- 'R-2215'
  guest_id        INTEGER NOT NULL REFERENCES lodging_guests(id),
  room_type_id    TEXT NOT NULL REFERENCES lodging_room_types(id),
  room_id         INTEGER REFERENCES lodging_rooms(id),   -- NULL = assign later
  arrival_date    TEXT NOT NULL,
  departure_date  TEXT NOT NULL,
  adults          INTEGER NOT NULL CHECK (adults >= 1),
  children        INTEGER NOT NULL DEFAULT 0,
  rate_paise      INTEGER NOT NULL CHECK (rate_paise > 0),
  eta             TEXT,                        -- 'HH:MM'
  source          TEXT NOT NULL,               -- phone | walk_in | email | travel_agent
  status          TEXT NOT NULL CHECK (status IN ('confirmed','checked_in','cancelled','no_show')),
  cancel_reason   TEXT,
  stay_id         INTEGER REFERENCES lodging_stays(id),
  notes           TEXT,
  version         INTEGER NOT NULL DEFAULT 0,
  CHECK (departure_date > arrival_date),
  CHECK (status <> 'cancelled' OR cancel_reason IS NOT NULL),
  CHECK (status <> 'checked_in' OR stay_id IS NOT NULL)
);

CREATE TABLE lodging_reservation_deposits (  -- advances taken before arrival
  id             INTEGER PRIMARY KEY,
  reservation_id INTEGER NOT NULL REFERENCES lodging_reservations(id),
  amount_paise   INTEGER NOT NULL CHECK (amount_paise > 0),
  method         TEXT NOT NULL,
  payment_ref    TEXT,
  receipt_no     TEXT NOT NULL UNIQUE,
  received_at    TEXT NOT NULL,
  received_by    TEXT NOT NULL,
  transferred_line_id INTEGER REFERENCES lodging_folio_lines(id),  -- set at check-in
  refunded_at    TEXT, refund_method TEXT, refund_ref TEXT          -- cancellation handling
);

CREATE TABLE lodging_reservation_events (
  id INTEGER PRIMARY KEY, reservation_id INTEGER NOT NULL, at TEXT NOT NULL, actor TEXT NOT NULL, text TEXT NOT NULL
);
```

### 5.7 Housekeeping

```sql
CREATE TABLE lodging_hk_tasks (
  id            INTEGER PRIMARY KEY,
  room_id       INTEGER NOT NULL REFERENCES lodging_rooms(id),
  kind          TEXT NOT NULL CHECK (kind IN ('departure_clean','stayover_service','pre_arrival_check')),
  status        TEXT NOT NULL CHECK (status IN ('open','in_progress','done','cancelled')),
  assigned_to   TEXT,
  opened_at     TEXT NOT NULL,
  started_at    TEXT,
  completed_at  TEXT,
  checklist_json TEXT NOT NULL,                -- [{item, done, done_at}]
  notes         TEXT
);
CREATE UNIQUE INDEX ux_lodging_hk_open ON lodging_hk_tasks(room_id) WHERE status IN ('open','in_progress');

CREATE TABLE lodging_maintenance_log (
  id INTEGER PRIMARY KEY, room_id INTEGER NOT NULL, at TEXT NOT NULL, actor TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('note','out_of_service','returned_to_service')), text TEXT
);
```

Default checklist (configurable later): Strip bed and change linen · Bathroom cleaned and restocked · Fresh towels placed · Dust surfaces, sweep and mop · AC / fan / TV / lights working · Drinking water and toiletries restocked · Checked for lost property and damage.

### 5.8 Audit, drafts

```sql
CREATE TABLE lodging_audit_log (               -- append-only (same triggers as folio)
  id           INTEGER PRIMARY KEY,
  at           TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  user_name    TEXT NOT NULL,
  role         TEXT NOT NULL,
  action       TEXT NOT NULL,                  -- code from §12.2, e.g. 'stay.checked_in'
  entity_type  TEXT NOT NULL,                  -- 'stay','room','reservation','posting','setting','guest'
  entity_id    TEXT NOT NULL,
  summary      TEXT NOT NULL,                  -- human sentence shown in the UI
  details_json TEXT,
  is_sensitive INTEGER NOT NULL DEFAULT 0      -- ID views, retention changes, permission changes
);
CREATE INDEX ix_lodging_audit_at ON lodging_audit_log(at DESC);

CREATE TABLE lodging_checkin_drafts (          -- survives app crash / navigation
  id INTEGER PRIMARY KEY, user_id TEXT NOT NULL, payload_json TEXT NOT NULL, updated_at TEXT NOT NULL
);  -- never store ID images or full ID numbers in drafts
```

### 5.9 Seed data (production)

13 rooms. **Room numbers, types and rates below are from the mockup and must be confirmed with Hotel Deepali before go-live** (decision D-1).

| Room | Floor | Type | Base rate | Max guests |
|---|---|---|---|---|
| 101, 102, 103, 104 | 1 | Standard · Non-AC (double bed) | ₹1,200 | 2 |
| 105 | 1 | Deluxe · AC (queen bed) | ₹1,800 | 3 |
| 201, 202, 203, 204, 205 | 2 | Deluxe · AC (queen bed) | ₹1,800 | 3 |
| 301, 302, 303 | 3 | Family Suite · AC (king + sofa bed) | ₹2,800 | 4 |

Tax rule seed: one row, `room_rent`, all tariffs, `rate_bp = 500`, label `GST 5%` — **placeholder; confirm the correct GST slab(s) with the property's accountant** (decision D-6). Because rules are slab-based, a tariff-dependent rate needs only new rows, no code.

Seeding runs from `LodgingSetupService.enable()` (§4.5), not from the migration.

A separate **demo seed** (dev builds only, never shipped) recreates the mockup's guests, stays, POS bills and reservations so screens can be compared side by side.

---

## 6. Status models and state machines

Three dimensions are **independent** and must never be merged into one field or one colour: **occupancy**, **housekeeping**, **money**. A room can be *Occupied + Service due + ₹3,313 due* at the same time.

### 6.1 Room occupancy status (derived, never stored)

Evaluate in this order for room *R* on business date *T*:

| # | Condition | Status | Label | Colour token |
|---|---|---|---|---|
| 1 | In-house stay exists and `expected_departure ≤ T` | `due_out` | Due out today | `--occ` tag, amber pill |
| 2 | In-house stay exists | `occupied` | Occupied | `--occ` (blue) |
| 3 | Confirmed reservation with `room_id = R` and `arrival_date = T` | `arriving` | Arriving today | `--res` (amber/ochre) |
| 4 | `hk_status = 'oos'` | `out_of_service` | Out of service | `--blk` (red) |
| 5 | otherwise | `vacant` | Vacant | neutral |

`overstay` = rule 1 **and** current time > checkout time + `overstay_grace_minutes`. Show a red "Overstay" chip on the card and a dashboard attention item.

**Sellable** = `vacant` **and** `hk_status = 'ready'`. Check-in to a room is allowed only if sellable, or if it is the room assigned to the reservation being checked in **and** `hk_status = 'ready'`.

### 6.2 Housekeeping status (stored on room)

```
            checkout                start cleaning          all checklist items ticked + Mark ready
 ready ───────────────▶ dirty ─────────────────▶ cleaning ───────────────────────────────▶ ready
   ▲                      ▲                                                                 │
   │  (stayover)          └─────────────── "Mark service due" (in-house room, daily) ◀──────┘
   │
   └── oos ◀── "Out of service" (only when no in-house stay; reason required)
        └──▶ "Return to service" ──▶ dirty   (must be cleaned before sale)
```

Labels depend on occupancy (mockup `hkInfo()`):

| hk_status | Room vacant | Room occupied |
|---|---|---|
| ready | Clean · ready | Serviced today |
| dirty | Dirty · to clean | Service due |
| cleaning | Cleaning · {name} | Servicing now |
| oos | Out of service | (not allowed) |

Rules:
- Checkout always sets `dirty` and opens a `departure_clean` task.
- `Mark clean & ready` is enabled only when every checklist item is ticked.
- `oos` is blocked while a stay is in house; blocked if a confirmed reservation is assigned to that room for an overlapping date (warn and require unassigning first).
- At business-date rollover, every in-house room with `hk_status='ready'` becomes `dirty` ("Service due") — setting `hk_daily_service` (default **on**).

### 6.3 Stay status

`in_house` → `checked_out`. No other transitions. No delete. A checked-out stay's folio is closed: only manager **reversal** or **refund** may be added afterwards (audited, reason required).

### 6.4 Reservation status

```
confirmed ──check-in──▶ checked_in      (creates stay; deposits transferred to folio)
    │──cancel (reason)──▶ cancelled
    └──no-show (on/after arrival date)──▶ no_show
```
Only `confirmed` reservations can be edited. Check-in allowed only on `arrival_date = T` (early check-in for a later date = edit dates first).

### 6.5 POS posting status

```
           (request)                      success
  ──────────────▶ pending ───────────────────────────▶ posted ──manager reverse / POS void──▶ reversed
                    │  timeout / error                    
                    ▼                                     
                  failed ──retry (same key)──▶ pending …  
                    └──"Settle in POS instead"──▶ withdrawn  (nothing ever reached folio)
```

| Status | On folio? | In balance? | Blocks checkout? | Actions |
|---|---|---|---|---|
| pending | No | No | **Yes** | Check status |
| posted | Yes (pos line) | Yes | No | View bill · Reverse (manager) |
| failed | No | No | **Yes** | Retry · Settle in POS instead |
| reversed | Yes (pos + reversal lines) | Net 0 | No | View |
| withdrawn | No | No | No | View |

A posting goes `pending → posted` inside one transaction (§10.2), so `pending/failed` only appear on genuine errors. The UI must still handle them.

### 6.6 Check-in draft

The draft (screens 05–10) is saved to `lodging_checkin_drafts` on every step change and every 5 s while typing. It is restored after navigation or app restart. Leaving the flow shows a toast "Check-in draft kept. Resume it from Check-in." The sidebar shows a "Draft" badge on Check-in. Discard asks for confirmation. Starting a new check-in while a draft exists asks "Replace the current check-in draft?". Drafts never contain ID images or full ID numbers.

---

## 7. Business rules

### 7.1 Money

- Store paise as integers. `₹1,800` = `180000`.
- Rounding: **round half up to the nearest paisa** per line. Tax per night = `round(rate_paise × rate_bp / 10000)`.
- UI display: Indian grouping `₹1,23,456`; show paise only if non-zero (`₹1,890` / `₹1,890.50`). Printed invoices and receipts **always** show 2 decimals.
- Negative values display with a real minus: `−₹500`.

### 7.2 Dates and times

- Business date = IST calendar date (`Asia/Kolkata`), configurable roll time `night_audit_time` (default 00:05).
- Check-in time 12:00, checkout time 11:00 (settings). These are displayed; they do not block actions.
- A stay covers nights `arrival_date … expected_departure − 1`. `expected_departure > arrival_date` always (no day-use in v1).

### 7.3 Availability

Room *R* is available for `[A, D)` (arrival inclusive, departure exclusive) when **none** of these overlap:

```
overlaps(a1,d1,a2,d2) = a1 < d2 AND a2 < d1
```
1. An in-house stay in *R*: interval `[stay.arrival_date, max(stay.expected_departure, T+1))`.
2. A `confirmed` reservation assigned to *R* (excluding the one being checked in or edited).
3. *R* is `oos`.

Additionally for check-in *today*: `hk_status = 'ready'`, and `adults + children ≤ max_occupancy`.

**Type-level check** for reservations without a room: for every night in `[A,D)`, `rooms of type − in-house stays of type − confirmed reservations of type (assigned or not)` must be ≥ 1. If not, show "No {type} room is free for every night of {dates}" and block save (manager may override with reason → audited as `reservation.overbooked`).

When dates change in a form and the selected room becomes unavailable, clear the selection and show a toast (mockup behaviour).

### 7.4 Room rent posting (night audit)

- **At check-in:** post the arrival night immediately (`room` line + `room_tax` line, business_date = arrival_date). Advance from the reservation and advance taken now are posted in the same transaction.
- **Night audit job** runs at `night_audit_time` **and on every app start** (catch-up, because the PC may be off at midnight). For each in-house stay and each date *N* from the last posted night + 1 to *T* where `N < expected_departure`: post `room` + `room_tax` for *N*. The unique indexes make this idempotent; run it as often as you like.
- **Overstay** (`T ≥ expected_departure`, still in house): **do not** silently charge. Show the overstay alert. Reception either **extends** the stay (posts the missing nights) or checks out with a manual extra charge (e.g. "Late checkout").
- **Early departure**: set `expected_departure = T` at checkout. No future nights are posted.
- Description: `Room rent · night of 4 Oct`; ref `RN-{room}-{MMDD}`. Tax description: `{tax_label} on room rent`.
- Rate and tax rate are **snapshotted on the stay** at check-in. Changing the tariff or tax settings later affects new stays only.

### 7.5 Folio ledger

- Lines ordered by `posted_at`, then `id`. Running balance after each line.
- **Balance = Σ amount_paise of all lines.** No separate stored balance. Cache only if profiling demands it, and assert equality in tests.
- Line types and signs:

| line_type | Sign | Created by | Display label |
|---|---|---|---|
| room | + | check-in / night audit / extend | Room rent |
| room_tax | + | same | Tax |
| pos | + | POS posting | Restaurant / Bar |
| extra | + | Reception (folio.extra) | Extra |
| adjustment | − | Manager (folio.adjust), reason required | Adjustment |
| payment | − | Payment / advance | Payment |
| refund | + | Refund of credit (money back to guest) | Refund |
| reversal | opposite of reversed line | Manager, reason required | Reversal |

- Reversed lines stay visible: strike-through description, "Reversed" pill, muted colour (mockup `tr.rev`).
- **Totals panel** (mockup): Room rent · GST on room · Restaurant & bar (pos + their reversals) · Extras · Adjustments · Payments & advances · Refunds · **Balance**. Charges total = Σ positive lines; Credits total = Σ |negative lines|.
- Estimated amount at checkout (shown under totals while in house) = balance + remaining nights × (rate + tax per night). Label it "before further restaurant charges".

### 7.6 Worked example (use as a unit test)

Hypothetical stay (not the mockup data): Deluxe ₹1,800, GST 5% (₹90/night), 2 nights, ₹3,000 advance at reservation.

| # | Line | Amount | Running |
|---|---|---:|---:|
| 1 | Payment · Advance UPI (from R-2195) | −3,000.00 | −3,000.00 |
| 2 | Room rent · night of 4 Oct | 1,800.00 | −1,200.00 |
| 3 | GST 5% on room rent | 90.00 | −1,110.00 |
| 4 | Restaurant · HBD-R-24858 | 567.00 | −543.00 |
| 5 | Room rent · night of 5 Oct | 1,800.00 | 1,257.00 |
| 6 | GST 5% on room rent | 90.00 | 1,347.00 |
| 7 | Payment · Cash at checkout | −1,347.00 | **0.00** |

Charges 4,347.00 · Credits 4,347.00 · Balance 0 → checkout allowed.

### 7.7 Payments

- Methods: Cash, UPI, Card, Bank transfer (configurable list). Non-cash **requires a reference**.
- Amount > 0. Sanity ceiling ₹2,00,000 per payment ("That looks too large. Check the amount.").
- Outside checkout, overpayment is allowed and becomes credit. At checkout, collecting more than the balance is blocked.
- Each payment gets a **receipt number** from sequence `receipt` (format `RCP-{n}`; confirm format and financial-year reset with the accountant, D-7) and a printable receipt.
- Split payments: multiple payment lines, one at a time.
- **Double-submit guard:** the Save button is disabled with a spinner on first click; the service also rejects an identical payment (same stay, amount, method, ref) within 10 seconds unless confirmed.

### 7.8 Extras, adjustments, reversals, refunds

- **Extra charge** (Reception): description from list (Extra mattress, Laundry, Early check-in, Late checkout, Damage/breakage, Other) + amount > 0. Restaurant items are **never** entered here; they come from POS.
- **Adjustment / discount** (Manager): reason required; cannot exceed total positive charges on the folio.
- **Reversal of a POS charge** (Manager): reason required; creates `reversal` line `−total`, posting → `reversed`. Explain in the dialog that the POS sale must be voided or re-billed in the POS separately.
- **Refund of credit**: allowed when balance < 0; amount = |balance|; method Cash/UPI/Bank transfer; confirmation dialog; creates `refund` line (+).

### 7.9 Checkout

**Review (Screen 23)** shows the bill preview and the pre-checkout checklist:
1. Restaurant charges all posted (no `pending`/`failed` postings for this stay).
2. Folio balance settled (= 0).
3. "Room key returned and room inspected" (checkbox; required).

**Settlement (Screen 24)**:
- If balance > 0: collect payment (method, amount ≤ balance, reference). Repeat until 0.
- If balance < 0: refund credit.
- If unresolved postings: blocking error with "Resolve" → Screen 21.
- **Confirm checkout** enabled only when (1) and (2) are satisfied and (3) is ticked.
- **Exception checkout** (Manager, `stay.checkout_exception`): only when blocked; reason required; marked clearly as a business-approval concept (D-3). Stores `checkout_exception`, audit `stay.checkout_exception` (sensitive = false, but highlighted in reports).

**On checkout (one transaction):** `status=checked_out`, `checked_out_at=now`, `expected_departure=min(expected_departure, T)`, assign `invoice_no`, room `hk_status=dirty`, open `departure_clean` task, delete ID image if retention = `until_checkout`, audit `stay.checked_out`. Then show Screen 25.

**Double-checkout guard:** button disables on click; service rejects if status already `checked_out`.

### 7.10 Check-in rules (summary; full validation in §9.B)

- Room must be sellable (or the reservation's ready room).
- Guest: name, 10-digit mobile, address, city, nationality required; passport number required if nationality ≠ Indian.
- **One lead guest = one in-house stay** (matched by normalised mobile). Error: "{Name} with this mobile number is already checked into Room {n}. One guest can't hold two rooms under the same registration…" with a link to the existing stay.
- ID step must be completed by camera, upload, or manual entry; name and document number required; staff must tick "I compared these details with the original document".
- Rate ≠ base rate requires a reason.
- Advance ≤ estimated stay total; non-cash advance requires reference.
- Occupants ≤ room type max.
- Confirm runs **all** validations again server-side inside the transaction (state may have changed since the step was completed).

### 7.11 Reservations

- Required: guest name, 10-digit mobile, arrival ≥ today, departure > arrival, adults ≥ 1, occupants ≤ type max, rate > 0.
- Room assignment optional; if set, must be available (§7.3).
- Advance optional; non-cash needs a reference; creates a deposit with receipt number.
- Cancel: reason required; releases the room; deposit handling per policy (D-5) — show a note, do not auto-refund.
- No-show: allowed on/after arrival date.
- Guest records are matched/created by normalised mobile.

### 7.12 Number formats

| Entity | Format | Example |
|---|---|---|
| Guest | `G-{0000}` | G-0313 |
| Stay | `S-{n}` | S-1047 |
| Reservation | `R-{n}` | R-2215 |
| Receipt | `RCP-{n}` (D-7) | RCP-5541 |
| Invoice | `INV/{FY}/{0000}` (D-7) | INV/2026-27/0001 |
| Extra / adjustment ref | `EX-{n}` / `ADJ-{n}` | EX-118 |
| Night rent ref | `RN-{room}-{MMDD}` | RN-204-1004 |

---

## 8. Design system

The mockup's `:root` CSS block is the token source. Copy it into `ui/styles/tokens.css`. Light theme only (brief: no dark mode).

### 8.1 Colour tokens

| Token | Hex | Use |
|---|---|---|
| `--bg` | `#F3F0EA` | App ground (warm off-white) |
| `--surface` | `#FFFFFF` | Cards, tables, drawers |
| `--surface-2` | `#FAF8F4` | Table headers, footers, subtle fills |
| `--sunk` | `#EDE9E1` | Wells, housekeeping columns, skeletons |
| `--ink` | `#24211D` | Primary text |
| `--ink-2` | `#5C554C` | Secondary text |
| `--ink-3` | `#8A8277` | Tertiary text, labels |
| `--line` / `--line-2` | `#E2DCD1` / `#EEE9E1` | Borders / inner dividers |
| `--accent` | `#D0761C` | Primary action (HotelBarDost amber) |
| `--accent-hi` | `#B9650F` | Primary hover |
| `--accent-ink` | `#8E4C0C` | Amber text, money due |
| `--accent-soft` | `#FBEBD5` | Selected states |
| `--occ` / `--occ-soft` | `#2C62A6` / `#E4EDF8` | Occupied |
| `--res` / `--res-soft` | `#9C7208` / `#FAF0D0` | Arriving / reserved / pending |
| `--blk` / `--blk-soft` | `#B3372B` / `#F8E4E1` | Out of service, errors, failed |
| `--cln` / `--cln-soft` | `#1D7A70` / `#DCF0ED` | Cleaning in progress |
| `--ok` / `--ok-soft` | `#2E7640` / `#E1F0E3` | Paid, ready, success, credit |
| `--pur` / `--pur-soft` | `#6B4FA3` / `#EEE8F7` | Restaurant/POS charges |
| Sidebar | `#2A2622` | Dark sidebar |

**Colour never carries meaning alone.** Every status has a text label (and usually an icon).

### 8.2 Type

| Role | Font | Use |
|---|---|---|
| Display | **Schibsted Grotesk** 600–800 | Page titles, room numbers, big money |
| UI / body | **Instrument Sans** 400–700 | Everything else, 14 px base |
| Data / refs | **IBM Plex Mono** 400–600 | Bill numbers, receipt numbers, stay codes |

Bundle the font files locally (offline). Fallback: `"Segoe UI", system-ui, sans-serif` / `Consolas`. Use `font-variant-numeric: tabular-nums` for every number in a column. Scale: 34 (balance), 22 (page title), 17 (drawer/modal title), 14.5 (card title), 14 (body), 13 (table), 12.5 (secondary), 11.5 (caption), 10.5 (eyebrow, uppercase, +0.09em).

### 8.3 Shape and spacing

Radius 6 px (controls), 9 px (cards), 12 px (modals). Shadows subtle (`--shadow`, `--shadow-pop`). Spacing on a 4 px grid; card padding 14–16 px; page padding 20–24 px; gaps 8/12/16.

### 8.4 Signature components (build these first, Gate 1)

| Component | Spec (see mockup CSS class) |
|---|---|
| **Key tag** (`.tag`) | Room number in a key-fob shape, hole dot at left. Filled blue when occupied/due, ochre outline+soft when arriving, red outline+soft when OOS, grey outline when vacant. Sizes: 30 px and 40 px (`.lg`). |
| **Room card** (`.rc`) | Key tag · type + beds + max · occupancy pill / guest name (+N) / meta row (checkout or ETA or next booking + balance or rate) / footer: housekeeping pill + one contextual quick action. OOS card has a diagonal-stripe background. |
| **Pill** (`.pill`) | 22 px, dot or icon + label. Classes: `p-vac p-occ p-due p-res p-blk p-cln p-ok p-dirty p-pur p-line`. |
| **Balance box** (`.balbox`) | Eyebrow ("Guest owes now" / "Guest in credit" / "Settled"), 34 px amount, sub-line. Amber when due, green when credit, neutral when zero. |
| **Folio type chip** (`.ty`) | Room rent, Tax, Restaurant/Bar, Extra, Payment, Adjustment, Reversal, Refund — each its own tint. |
| **KPI strip** (`.kpis`) | One card, six clickable cells divided by hairlines. Each opens the filtered screen. |
| **Segmented filter** (`.seg`) | Dark selected segment, counts in each segment. |
| **Stepper** (`.steps`) | Numbered steps, done = green check, current = amber; clicking a past step goes back. |
| **Drawer** | Right side, 460 px, header with key tag, scrolling body, sticky footer actions. |
| **Modal** | 520 px (760 wide variant); footer with Cancel left of primary. |
| **Toast** | Bottom right, dark; error variant red; optional action button (e.g. Retry). |
| **Command palette** | Ctrl K; grouped results; arrow keys + Enter. |
| **Empty state** (`.empty`) | Icon circle, title, one-sentence explanation, optional action. |
| **Note** (`.note`) | warn / err / ok / info / neutral inline banners with icon. |
| **Status bar** | Bottom: database, POS link, printer, webcam, occupancy count, user · role, version. Clicking POS → Screen 21, printer → Screen 32. |

### 8.5 Window and layout

- Native Windows window (use the POS's existing chrome; the mockup's custom title bar is only a preview).
- Minimum window 1280×720; designed at **1366×768** and **1920×1080**. No mobile layout. Above 1600 px the content max-width is 1560 px.
- Fixed left sidebar 220 px (dark), top bar 52 px (breadcrumb, search, date/time + shift, user), content scrolls, status bar 26 px.
- Sidebar groups: **Operations** (Dashboard, Rooms, Check-in, Active stays, Reservations, Guests) · **Restaurant link** (Charge to room, Posting status) · **Management** (Housekeeping, Reports, Settings). Badges: Rooms "{n} free", Active stays count, Reservations "{n} today", Housekeeping count to clean, Posting status red count of pending+failed, Check-in "Draft".

### 8.6 Interaction rules

- Keyboard-first: every action reachable by keyboard; visible amber focus ring (2 px, offset 2).
- Shortcuts: `Ctrl K` or `/` search · `Alt N` new check-in · `Alt R` rooms · `Alt D` dashboard · `Alt S` active stays · `Ctrl Enter` next step / confirm in check-in · `Space` capture photo on ID step · `Esc` closes palette → modal → drawer.
- Primary action always bottom-right of its card/drawer/modal, or top-right of the page header.
- Inline validation under the field (red border + message). On submit with errors: focus the first bad field and toast "Fix the highlighted fields to continue."
- Every mutating button: disabled + spinner while saving. No double submits.
- Confirm dialogs only for destructive or irreversible actions (discard draft, cancel reservation, reverse charge, refund, checkout exception, out of service).
- Transitions 120–180 ms; honour Windows "reduce animations".

### 8.7 Copy rules

Plain, short, specific. Buttons say what happens ("Post ₹567 to Room 102", "Confirm checkout"). Toasts confirm the result ("₹1,000 collected. ₹347 still due."). Errors say what went wrong and how to fix it, no apologies. Use the user's words: room, guest, folio, advance, checkout. All strings go through i18n keys (English now; Marathi later — the POS is bilingual).

---

## 9. Screen specifications

Screen numbers match the mockup's "Screen index & handoff" page. Each screen lists **Purpose · Content · Actions · Rules · States**. "States" means every empty, loading, error and success variant that must exist.

Global states for every list screen: **loading** (skeleton rows, not a spinner on a blank page), **empty** (designed empty state with next action), **error** (inline note with Retry), **database not responding** (red banner across the top: "Local database not responding. You can view data, but saving is paused. Nothing has been changed." + "Retry connection"; every save shows an error toast instead of failing silently).

### A. Home and navigation

#### 01 · Lodging dashboard
- **Purpose:** the shift's starting point. What needs doing now.
- **Content:**
  - Header "Today at Hotel Deepali", date, check-in/checkout times; actions **New reservation**, **New check-in (Alt N)**.
  - Draft banner when a check-in draft exists → "Resume check-in".
  - KPI strip (each cell clickable): **Available to sell** (n of 13 + room numbers) → Rooms filtered "Ready to sell"/"Vacant" · **In house** (rooms · occupancy % of sellable rooms, guest count) → Active stays · **Arrivals today** (arrived / expected) → Reservations "Arriving today" · **Departures today** (done / total) → Rooms "Due out" · **Rooms to clean** (vacant rooms dirty or cleaning) → Housekeeping · **Outstanding in house** (Σ positive balances, folio count) → Active stays.
  - **Room status** mini-board: 13 tiles (number, occupancy + first name, housekeeping label), legend. Tile → Room drawer (03).
  - **Arrivals** list: key tag, guest, reservation code, guests, ETA, advance; **Check in** button or "Arrived" pill.
  - **Departures** list: due-out stays with balance and pending-POS warning + **Check out**; then checked-out-today rows with "Done".
  - **Needs attention**: pending/failed postings (→ 21), due-out with unpaid balance (→ folio), overstays, out-of-service rooms (→ HK task). Empty: green "Nothing needs attention right now."
  - **Quick actions**: Walk-in, Take payment (stay picker), Charge to room, Housekeeping, Find guest (palette), Day report.
- **Rules:** occupancy % = in-house rooms ÷ (13 − OOS rooms). All numbers derive from the same services as their detail screens (never separately computed).
- **States:** no arrivals ("No arrivals today"), no departures, all clear.

#### 02 · Room board
- **Purpose:** answer "which rooms can I sell right now?" in one glance.
- **Content:** title, subtitle "13 rooms · occupancy and housekeeping are tracked separately"; **Grid / List** toggle; **New check-in**.
  - Filters (two independent segmented controls with counts): Occupancy — All · Ready to sell · Vacant · Occupied · Due out · Arriving · Out of service. Housekeeping — Any · Clean · Dirty/service due · Cleaning.
  - **Grid:** grouped by floor ("First floor 101 · 102 …"), responsive card grid (min 212 px). Room card per §8.4.
  - **List:** table — Room, Type, Occupancy, Guest/next arrival, Arrived, Checkout, Balance, Housekeeping, action.
- **Quick action per card** (exactly one): Occupied → Folio · Due out → **Check out** · Arriving → **Check in** · OOS → Details · Vacant+ready → **Check in** · Vacant+dirty → Clean room · Vacant+cleaning → Cleaning…
- **Rules:** card click (not on its button) opens drawer 03. Enter/Space on a focused card opens it. Remember last filter and view per user.
- **States:** no rooms match filters → "Show all 13 rooms".

#### 03 · Room details drawer
- **Header:** large key tag, "Room 204", type · beds · max · base rate. Pills: occupancy + housekeeping.
- **Occupied:** balance box (owes / credit / settled, charges · paid); red note if pending/failed postings ("Not in balance"); current stay details (guest +N, mobile, stay dates/times/nights, occupants, tariff, masked ID). Footer: **Open folio**, Payment, Check out.
- **Arriving:** reservation note (guest, ETA, advance), details. Footer: **Check in**, Reservation.
- **OOS:** red note with reason. Footer: Housekeeping & maintenance.
- **Vacant:** ready/cleaning/dirty note, next booking. Footer (ready): **Check in here**, Reserve, Housekeeping. Footer (not ready): Open cleaning task.
- **Always:** Room note textarea + Save note (audited); Recent activity (last 4 audit entries for this room/stay).

#### 04 · Global search / command palette
- Opens with Ctrl K, `/`, or top-bar search. Input placeholder "Room number, guest name, mobile, reservation or POS bill…".
- Result groups: **Actions** (New walk-in, New reservation, Record payment, Charge POS bill, Housekeeping, Posting status, Reports, Audit trail) · **Rooms** (number/type match) · **In-house guests** (name, mobile, stay code, room) · **Reservations** · **Guest directory** (≥ 3 chars) · **POS bills** (≥ 4 chars).
- Empty query shows top actions + recent stays. No match: "Nothing found for '…'. Search by room number, guest name, mobile number or reservation ID."
- Keyboard: ↑/↓ move, Enter open, Esc close. Respects permissions (no contact details of non-in-house guests for Reception).

### B. Guest registration and check-in (guided flow)

Layout for 05–10: page header (title "New walk-in check-in" or "Check in reservation R-…", Discard), **5-step stepper**, main card with step body and footer (Back · Continue / Confirm check-in), and a sticky **Booking summary** at right (room tag + type, guest, dates/nights, occupants, ID status pill, room rent, GST, estimated total, advances, due at checkout, note "Estimate excludes restaurant charges…"). Steps: 1 Room & dates · 2 ID document · 3 Guest details · 4 Tariff & advance · 5 Review. Moving forward validates every earlier step; going back never loses data.

#### 05 · Room & stay
- Arrival type: **Walk-in** / **From reservation** (dropdown of today's confirmed reservations → prefills room, dates, occupants, rate, guest, advance).
- Fields: Arrival (today, read-only, shows time) · **Expected departure*** (date, min tomorrow; hint "n nights · out by 11:00") · **Adults*** (1–6) · Children (0–4, hint "Under 12").
- Room type filter (All / Standard / Deluxe AC / Suite) and **room picker grid**: each room shows number, type, and either "Free · clean · ₹rate" or the reason it's unavailable ("Occupied until 6 Oct", "Reserved 6–8 Oct (R-2211)", "Out of service", "Not cleaned yet", "Cleaning in progress", "Max 2 guests"). Unavailable rooms are visibly disabled and not selectable.
- **Validation:** room required; departure > today; adults ≥ 1; occupants ≤ max; room still free for the dates.
- **Empty state:** "No rooms available for these dates" + explanation + "Open housekeeping".

#### 06 · Guest registration form
- Fields: **Lead guest name*** · **Mobile*** (10 digits; returning guest hint "Returning guest: {name} · n previous stay(s)" and prefill on match) · **Address*** (hint when not on scanned ID: "Not on the scanned document. Ask the guest.") · **City*** · **Nationality*** (default Indian) · **Passport number*** (only when nationality ≠ Indian; hint about property policy) · Email · Purpose of visit (Leisure, Business, Family visit, Wedding/function, Medical, Other) · Emergency contact.
- **Accompanying guests**: "Add person" rows (name, relation, age, remove). Counter "n of m expected".
- Prefill from confirmed ID: name (title case), address/city when present, nationality from passport. Banner "Name and address filled from the confirmed {doc}. Edit if needed."
- **Validation:** all required fields; mobile 10 digits; duplicate in-house lead guest blocked (§7.10).

#### 07 · ID capture workstation
- Document type segmented: Aadhaar card · Driving licence · Passport · Voter ID · Other photo ID.
- **Camera panel** (4:3, dark): idle ("Capture the guest's ID…") → **live** preview with corner frame guides and "LIVE · {camera name}" → **captured** image with "CAPTURED" badge → **processing** overlay "Reading text…".
- Buttons by state: idle: **Open camera**, Upload image, Enter manually · live: **Capture (Space)**, Upload instead, Enter manually · captured: Retake, Upload another.
- Privacy line: "Image is used to fill the form. It is not kept after check-in." / "…kept with the stay record and visible to managers only."
- Right side before capture: "How this works" (4 steps) and the warning "Reading text from an image does not prove the document is genuine or that it belongs to the guest. Staff must look at the original document and the guest."
- **Failure states (all required):**
  - **Camera unavailable/denied:** "Windows blocked camera access for this app, or no webcam is connected. Allow camera access in Windows Settings → Privacy → Camera, then retry. You can also upload a photo or type the details." + Retry camera.
  - **Blurry image:** warning on review "Image looks blurry, so several fields need checking. Retake for a clearer read, or correct them by hand."; affected fields marked "Check".
  - **Unsupported / not recognised document:** "This doesn't look like a {type}…" + Retake + Enter details manually.
  - **OCR failure:** "Couldn't read text from the image. The image is kept on screen for reference. Enter the details by hand."
- Upload accepts JPG/PNG only ("Choose an image file (JPG or PNG).").

#### 08 · OCR review and verification
- Side by side: captured image (left) · extracted fields (right) titled "Extracted details" with a purple "Read from image" tag (mockup: "Mock extraction" — only while the OCR provider is the mock).
- Field rows per document type: Full name* · Date of birth · Gender · Document no.* · Address · Nationality · Valid until. Each row: label · editable input · confidence chip **Clear** (green) / **Check** (amber, input highlighted) / **Not found** (grey, placeholder "Not on this document — leave blank or type") / **Manual**.
- Aadhaar document number is displayed and kept **masked** (`XXXX XXXX 7316`) — the full number is never shown, typed into storage, or persisted (§11).
- Note: "Only the last 4 characters of the document number are shown after check-in."
- **Keep ID image?** radio: Don't keep image (default) / Keep with stay (managers only); hint "Retention period is the owner's policy decision." Hidden if global retention = `none`.
- **Required checkbox:** "I compared these details with the original document" — "Required before continuing. This is recorded against your name." When confirmed: green note "Details confirmed by {user} at {time}" + Edit.
- Record which fields staff changed after OCR (`fields_corrected`).

#### 09 · Stay details and tariff
- Rate per night (₹)* (prefilled base rate; hint "Base rate ₹x · type") · Tax (read-only label from tax rule) · Nights (read-only).
- **Reason for rate change*** appears only when rate ≠ base rate (audited).
- Money table: Room rent n × rate · GST · **Estimated stay total** · Advance already paid (reservation) · Advance collected now · **Expected balance at checkout**.
- Advance (₹) · Method · Reference (required unless Cash).
- Special notes.
- **Validation:** rate > 0; reason when changed; 0 ≤ advance ≤ estimated total; reference for non-cash.

#### 10 · Check-in review and confirmation
- Four review cards, each with **Edit** jumping to its step: Room & stay · Guest · ID document (type, masked number, read from image / entered manually, confirmed by, image kept or not) · Payment.
- Notes card; info note: "Confirming sets Room {n} to Occupied, opens a guest folio, posts tonight's room rent and records the ₹x advance."
- **Confirm check-in** (large primary, Ctrl Enter): disables + "Saving…". Server re-validates everything. Failure (e.g. room just taken): toast "Something changed. Check the highlighted step." and jump to the step.
- **Transaction:** upsert guest by mobile → create stay → occupants → ID document record → transfer reservation deposits (payment lines "Advance · UPI (from R-2195)") → post arrival night (room + tax) → advance payment line + receipt → reservation `checked_in` + event → audit → delete draft.

#### 11 · Check-in success
- Header card: green check, "{Guest} is checked in", room, dates, confirmation code, time; **Room board**, **Open guest folio** (primary).
- **Registration card preview** (A5) with Print: property header (name, address, GSTIN), stay code, guest name, mobile, address, nationality, ID type + last 4, room/type, arrival, expected departure, occupants (+ names), tariff, purpose, signature lines (guest / receptionist). Footer: "Layout to be finalised with the property · not a statutory form".
- **Advance receipt preview** (80 mm thermal) with Print, or empty state "No advance taken".
- Auto-print registration card if setting `reg_card_auto` is on.

### C. Stays and reservations

#### 12 · Active stays
- Search (name, room, mobile, stay code) — filters as you type.
- Filters with counts: All · Due out today · Balance due · In credit · POS issue.
- Table: Room tag · Guest (+ code, mobile) · Pax · Arrived (date time) · Checkout · Nights (posted / booked) · Charges · Paid · **Balance** (amber due / green credit / "Settled") · Status (Occupied / Due out + red "POS n" pill) · action (Check out for due-out, else Payment). Row → folio.
- **States:** loading skeleton; "No guests in house" + New check-in; "No stays match" + Clear filters.

#### 13 · Stay details / guest folio  ★ (one of the two most important screens)
- **Header:** key tag, guest name, code · dates · guests · rate. Actions: Charge POS bill · Charge / adjustment · Check out. Checked-out: "Checked out {date time}" pill + Final bill.
- **Red banner** when postings are pending/failed: "n restaurant bills not on this folio yet: … Not included in the balance and must be resolved before checkout." + Resolve.
- **Right column (sticky):** balance box · **Record payment** (large primary) · Summary table (§7.5) · estimate at checkout · mobile, checkout time, room housekeeping pill.
- **Tabs:**
  - **Folio ledger**: type filter (All n · Charges · Restaurant & bar · Payments · Adjustments); table Date+time · Type chip · Description (+ "By {user} · reason" / "Posted from {POS terminal}") · Reference (POS bill → bill detail 20; receipt → receipt preview) · Charge · Credit · **Balance (running)**; footer totals; note when a filter is active "filter applies to rows only".
  - **Guest & ID**: contact details, companions; ID type, masked number, capture method, image kept or not; **View ID image** (manager only; reason dialog; audited as sensitive; image shown to that viewer only; Hide image).
  - **Stay details**: code, source, room/type, arrived, departure, nights posted of booked, tariff, occupants, purpose, notes; **Change departure date** (blocks if an assigned reservation conflicts: "Room 204 is reserved from 7 Oct (R-…). Move the reservation or the guest first."). Move room: disabled with tooltip "Not available in this version" (D-9).
  - **Activity**: timeline of audit entries for this stay.

#### 14 · Reservations list
- Tabs with counts: Upcoming (confirmed) · Arriving today · Checked in · Cancelled · No-show · All.
- Search (name, mobile, ID) + arrival date range (from/to) + Clear.
- Table: ID · Guest (+ mobile) · Dates (nights, ETA) · Room tag or "Unassigned · type" · Guests · Advance · Source · Status pill · Check in (only confirmed + today). Row → 16.
- Empty: "No reservations here" (+ filtered variant) + New reservation.

#### 15 · Create / edit reservation
- Sections: Guest (name*, mobile*, email) · Stay (arrival*, departure* with nights hint, adults, children) · Room type segmented · Room picker ("Assign later" + rooms with free/conflict reason) · Rate*, Expected arrival time, Source · Advance (amount, method, reference) — on edit with existing advance: read-only note · Notes.
- Right summary: guest, dates, nights, room, estimated total incl. GST, advance; note "Confirmation by SMS/WhatsApp is not part of this release."
- Save → Reservation details with toast "Reservation R-… created." / "Reservation updated."

#### 16 · Reservation details
- Header: room tag (or "—"), guest, code, dates, nights, status pill. Actions (confirmed): Cancel reservation (reason) · Mark no-show (on/after arrival) · Edit · **Check in** (only on arrival day; otherwise disabled "Check in on {date}"). Checked in: Open stay.
- Cards: Booking (room/type, guests, rate, estimated, ETA, source, created by/at, cancel reason, notes) · Contact (mobile, email, city, history count, Guest profile) · **Timeline** (events newest first).
- Right: Advance received box; Record advance (if none); note on refund policy for cancelled/no-show with advance (D-5).

#### 17 · Guest directory and history
- Privacy note banner. Search name/mobile/city.
- Table: Guest (+ code) · Mobile (**masked** `90••• •1021` for Reception unless in house) · City · ID on file (type ·· last4) · Visits · Last stay · Status (In house · room / Booked / Past guest). Row → guest profile.
- **Guest profile:** stay history table (row → folio), reservations, Contact card (address hidden for Reception unless in house), Identity card (masked). Action: New reservation (prefilled).

### D. Restaurant and POS integration

These screens appear in **two places**: inside the Lodging module (for reception), and the **Charge to Room** dialog inside the POS billing screen (for the POS operator; §10.3). Same components, same service.

#### 18 · Room-charge order selection
- Lodging-side page "Charge a restaurant bill to a room": left list "Open bills in POS · today" (bill no, outlet, location, time, KOT, total, status pill: Bill ready / Order in preparation / Posted to {room} / Pending / Failed / Paid in POS).
- **Order in preparation** (no final bill): "This order is still being prepared and has no final bill. It can be charged to a room only after the POS finalises the bill." — no charge action.
- Already posted: "Already charged to Room {n} ({guest}). It can't be posted again." + View folio, Bill details.
- Ready bill: item table (read-only), subtotal, taxes (POS), total; POS payment buttons (Cash, UPI, Card, Khata — unchanged POS methods) + **Charge to room**.
- **Find stay:** search by room number or guest name; lists **only in-house stays** (key tag, guest, code, departure, "due out today" flag). Empty: "No matching in-house guest. Check the room number. Charges can only go to a guest who is currently checked in."

#### 19 · Room-charge confirmation
- Two columns: **Bill** (POS bill, outlet/location, subtotal, taxes, total) · **Charge to** (key tag, guest, stay code, departure; folio now → after posting).
- Required checkbox: "Guest confirmed room {n} and name {guest} and signed the POS bill."
- **Post ₹x to Room n** (primary). While posting: full-panel "Posting HBD-R-… to Room n… Keep this window open. Pressing again won't create a second charge."
- Results: **Posted** (green; new balance; "the bill now closes as Charged to room") · **Pending** (amber; "Not on the folio. Don't take another payment for this bill.") · **Failed** (red; "Nothing was added to the folio and the bill is still open in POS. Retry uses the same posting key, so it can't double-charge. Or settle the bill another way in POS." + Retry posting).

#### 20 · Folio restaurant entry (bill detail)
- Modal from any POS reference: title "{Outlet} bill {no}", location · date time; status pill; "Source: HotelBarDost POS · read-only here".
- Item table (item, qty, rate, amount), subtotal, taxes (as billed by POS), total.
- Charged to (room, guest, stay), posted at + terminal, posting key, attempts, status note.
- Reversed explanation note when reversed. Actions: Reverse charge (manager; reason; explains POS void is separate) · Open in POS (deep link if the POS supports it, otherwise hide) · Close.

#### 21 · POS integration status
- Info note: "Each POS bill can post to one folio once. Retries reuse the same posting key, so a retry never creates a second charge."
- Tabs with counts: All · Pending · Failed · Posted · Reversed.
- Table: Sent · POS bill (→ 20) · Outlet (+ location) · Room · guest (checked-out flag) · Amount · Status (+ message) · Attempts · Action: Failed → **Retry** + "Settle in POS" (withdraw; confirm) · Pending → **Check status** · Posted/Reversed → Folio.
- Empty per tab: "No {status} room charges."

### E. Payments, checkout and housekeeping

#### 22 · Record payment
- Modal from folio, drawer, stays list, dashboard ("Take a payment" → stay picker first).
- Balance box; info when nothing owed ("A payment here will be held as an advance against future charges.").
- Method radio buttons · Amount* (prefilled with balance; quick fills Full / Half) · Reference* (hidden for cash) · Note · "Allocated to: this guest's folio balance. Received by {user}. A receipt number is generated on save."
- Save → then a **receipt modal** (80 mm preview) with Print receipt / Done; toast; balance updates everywhere.

#### 23 · Checkout review
- Header: key tag, "Check out {guest}", code, dates, nights; **early departure** warning if before expected date. Action: Full folio.
- Stepper (Review bill · Settle & check out).
- **Bill preview** (A4 layout, "BILL PREVIEW"): property header, guest/company, room/type, arrival/departure, lines grouped: room rent (n nights × rate, dates) · GST · each POS bill (with reversed note) · reversals · extras/adjustments · Total charges · each payment/refund (method, receipt, date) · Balance due / Credit / Balance. Footer: "Restaurant and bar amounts are as billed by HotelBarDost POS. Tax presentation to be confirmed with the property's accountant."
- Right: balance box (To collect / To refund / Balance), "Before checkout" checklist (§7.9) with live ticks, **Continue to settlement**.

#### 24 · Checkout settlement
- Blocking red note for unresolved postings + Resolve.
- Collect payment block (balance > 0): method, amount (≤ balance; hint about split payments), reference; **Collect payment**; toast "₹x collected. ₹y still due." / "Folio settled."
- Refund block (balance < 0): method select + **Refund ₹x** (confirm dialog).
- Settled note when 0.
- Footer: Back · [Check out with exception — Manager] · **Confirm checkout** (disabled until allowed). Under it, when blocked: "Exception checkout is a concept for business approval; it is not assumed to be allowed."

#### 25 · Checkout success
- Header: check (green, or amber if exception), "{Guest} checked out", departed at, code; **Room board**, **Room {n} cleaning task**.
- Three notes: Settled in full / Balance remains + exception reason · Room {n}: Dirty · to clean — housekeeping can start · Folio closed (n entries).
- **Final bill** (A4) with Print. Auto-print if `final_bill_a4` on.

#### 26 · Housekeeping board
- Header + "On duty: {names}".
- Four columns with counts: **To clean** · **Cleaning now** · **Clean / serviced** · **Out of service**. Card: key tag, type, occupancy pill, one line of context (Guest left · full clean / Daily service for in-house guest / {name} since {time} · 3/7 done / Ready to sell / Ready · guest arriving {ETA} / OOS reason); "Arrival tomorrow" pill when a vacant dirty room has a booking tomorrow. Card → 27.
- Column empty texts: "No rooms waiting." / "Nobody is cleaning right now." / "No clean rooms." / "All rooms in service."

#### 27 · Room cleaning details (drawer)
- Header: key tag, "Room n · cleaning task", type. Pills.
- OOS: red reason note. Cleaning: assigned to, started at.
- Checklist (7 items) — tickable only while cleaning; counter n/7; hint "Start cleaning to tick items." when dirty.
- Maintenance note + Save note.
- Occupied: info "Guest in room: {name} · out {date}. Knock and ask before servicing."
- Footer by state: dirty → assign (staff select) + **Start cleaning** · cleaning → **Mark clean & ready** (disabled until all ticked, hint) · ready → Mark as dirty / Mark service due · OOS → **Return to service** (→ dirty, toast "needs cleaning before it can be sold") · vacant & not OOS → **Out of service** (reason dialog).

### F. Reports, configuration and security

#### 28 · Lodging reports
- Range: Today · Last 7 days · This month · Custom (v1 must implement all four).
- KPI strip: **Occupancy** (rooms sold ÷ sellable rooms) · **Room revenue** (Σ room lines, before GST) · **ADR** (room revenue ÷ rooms sold) · **RevPAR** (room revenue ÷ sellable rooms) · **Collected** (Σ payments − refunds, count) · **Restaurant to rooms** (Σ pos lines net of reversals).
- **Rooms occupied per night** bar chart (last 8 nights; today highlighted; labels on bars; y scale to sellable rooms).
- **Collections by method** horizontal bars + receipt list.
- Cards: Arrivals & departures (arrived / expected / departed / due out) · Outstanding folios (room, guest, balance → folio) · Cancellations & no-shows.
- Export: Excel (.xlsx) and PDF for every report (Phase 8).
- Definitions are exact: a "room sold" for night N = a stay with a `room` line for N (not reversed).

#### 29 · Room and tariff configuration
- Room types table: type, beds, max guests (editable), base rate (editable), rooms of this type.
- Tax rules: list of slabs (from/to tariff, rate, label, effective from) — add/edit; hint "Applies to new stays. Confirm the correct rate with the property's accountant."
- Check-in time, checkout time, overstay grace.
- Rooms table: room tag, floor, type (editable unless in house), status (In service / OOS), note. Add/deactivate room: Administrator only (rooms with history are deactivated, never deleted).
- Reception: read-only with "Switch to a manager login to edit".
- Every change audited (`tariff.changed`, `tax.changed`, `room.type_changed`).

#### 30 · Staff and permissions
- Staff list (name, role, shift, login status) — from POS users if shared.
- Permission matrix (§2.2) as checkboxes; Administrator column locked on. Changes audited as sensitive.
- Note on housekeeping login (D-10).

#### 31 · Audit trail
- Manager/Admin only; Reception sees an empty state "Manager access only".
- Search + filters: All · Check-in/out · Money · Rooms · Sensitive access. Count; read-only.
- Table: When · Who (+ role) · Action (+ red "Sensitive" pill) · Details.
- Export to CSV (Admin).

#### 32 · Lodging settings and printing
- Property: name, address, GSTIN, phone, state; date format; currency (₹, en-IN, read-only).
- Documents: print registration card after check-in (A5) · receipts on 80 mm thermal · final bill on A4 · receipt footer text. Template preview for each.
- Devices: thermal printer (status, Print test page) · A4 printer · webcam (Test, camera picker) · POS link (status). Each shows Online / Offline / Not tested.
- ID images retention: Never keep (default) · Keep until checkout, then delete · Keep for N days (owner policy). Warning: "The app doesn't decide legal retention periods. The owner should confirm requirements with a professional before go-live." Changes audited as sensitive.
- Backup: last backup time (from POS backup if shared), Back up now.

---

## 10. POS integration contract

### 10.1 Principles

1. **The POS stays the source of truth** for orders, KOT, items, taxes, stock, excise and the original sale. Lodging stores only a read-only **snapshot** for display and the folio amount.
2. A POS bill can be charged to **exactly one** stay, **at most once**. Idempotency key = `'bills:' + bills.id` (TEXT; the prefix leaves room for `bar_orders` later). `pos_bill_no` = `bills.bill_number` for display.
3. Only **finalised** bills can be charged. Orders in preparation cannot.
4. Only **in-house** stays are eligible.
5. Nothing appears in a folio balance until the posting is `posted`.
6. Retrying never creates a second charge.
7. **The POS bill is settled to `room` if and only if the folio line exists.** Never one without the other.

### 10.2 Integration mode: same process, same transaction

One PC, one Electron process, one sql.js database. LAN/HTTP mode is out of scope. Keep the full status model (`pending / posted / failed / reversed / withdrawn`) because genuine errors (constraint failure, save failure, stay checked out a moment earlier) still happen and the UI must show them.

**Critical rule.** The settlement and the posting must happen in **one transaction in the main process**, not as two IPC calls from the renderer. If the renderer calls `lodging:postPosCharge` and then `billing:completePayment` separately, a failure between them leaves a folio charge on an open bill. The cashier then takes cash too, and the guest pays twice. So:

```js
// services/billing/BillingTransactionService.js — inside completePayment(), method === 'room'
db.exec('BEGIN');
try {
  const r = LodgingPostingService.postInTransaction(db, snapshotFromBill(bill), stayId, operator); // no BEGIN/COMMIT inside
  if (r.status !== 'posted' && r.status !== 'already_posted') throw new PostingRejected(r);
  insertPayment(db, { billId, method: 'room', amount: bill.total, reference: `lodging:${r.postingId}` });
  markBillSettled(db, billId);
  db.exec('COMMIT');
} catch (e) {
  db.exec('ROLLBACK');
  // record a 'failed' posting row in its OWN small transaction so Posting status shows it
  LodgingPostingService.recordFailure(db, bill, stayId, operator, e);
  throw e;
}
saveDb();
```

`LodgingPostingService` exposes two forms: `post(...)` (opens its own transaction, used by the lodging screens and retry) and `postInTransaction(db, ...)` (used inside `completePayment`). Same validation code underneath.

### 10.3 The POS change (one commit, three touchpoints, landed at merge)

1. **"Charge to Room" tender** in the POS pay modal (`PosScreen` payment UI + `BillingTransactionService.completePayment`). Shown only when `lodging_enabled='1'`. Opens the shared Find-stay dialog (Screen 18) → Confirm dialog (Screen 19). On confirm, `completePayment` runs the transaction in §10.2: `payments.method='room'`, `payments.reference='lodging:<posting_id>'`, bill settled only if the posting succeeded. On failure the bill stays open and the other tenders remain available.
2. **Void hook.** Cancelling/voiding a bill that has a `method='room'` payment calls `LodgingPostingService.reverseInTransaction(db, posBillId, reason, actor)` inside the void's own transaction. If the stay is already checked out, the void is **blocked**: "This bill is on a closed room folio. Ask the manager." (D-8).
3. **Day-close and reports accounting.** `method='room'` must **not** count as cash/UPI/card collected in `shifts:getStats`, `ShiftCashModal`, or any sales summary that totals payments by method; the money is collected on the lodging folio, not in the drawer. It **does** still count as a sale (revenue, tax, stock and excise are unchanged). Audit every query that sums `payments` by method and show "Charged to rooms" as its own line where totals are displayed.

Nothing else in the POS changes: orders, KOT, stock, excise, menu, other reports.

### 10.4 Service interface (`window.api.lodging.*`, `electron/ipc/lodging.js`)

```ts
listChargeableStays(query?: string): Promise<Array<{
  stayId: number; stayCode: string; roomNumber: string; guestName: string;
  expectedDeparture: string; dueOutToday: boolean; balancePaise: number;
}>>;

// Idempotent. Safe to call again with the same posBillId.
postPosCharge(input: {
  posBillId: string;          // 'bills:12345'
  posBillNo: string;          // bills.bill_number
  outlet: 'Restaurant' | 'Bar' | string;
  location?: string; kotRef?: string;
  billAt: string;             // bills timestamp as stored
  items: Array<{ name: string; qty: number; ratePaise: number }>;
  subtotalPaise: number; taxPaise: number;
  totalPaise: number;         // Math.round(bills.total * 100) — see conversion rule below
  stayId: number; operator: string; guestConfirmed: true;
}): Promise<
  | { status: 'posted'; postingId: number; folioLineId: number; newBalancePaise: number }
  | { status: 'already_posted'; postingId: number; stayId: number; roomNumber: string }
  | { status: 'rejected'; code: 'LODGING_DISABLED' | 'STAY_NOT_IN_HOUSE' | 'BILL_NOT_FINAL' | 'BILL_NOT_FOUND'
                              | 'KEY_USED_FOR_OTHER_STAY' | 'VALIDATION'; message: string }
  | { status: 'failed'; code: 'DB_ERROR' | 'SAVE_FAILED'; message: string }
>;

getPostingStatus(posBillId: string): Promise<{ status: PostingStatus; stayId?: number; message?: string }>;
retryPosting(posBillId: string): Promise<SameAsPostPosCharge>;      // reuses stored snapshot; re-reads the bill to confirm it's still unsettled
withdrawPosting(posBillId: string, reason: string): Promise<void>;  // failed → withdrawn
reversePosCharge(posBillId: string, reason: string, actor: string): Promise<{ newBalancePaise: number }>;
```

**Money conversion at the seam.** POS stores rupees as `REAL`.
- `totalPaise = Math.round(bills.total * 100)`. **The folio amount is always this value.**
- `subtotalPaise` and `taxPaise` are converted the same way **for display only**. Because of float rounding they may differ from `totalPaise` by 1 paisa; do **not** reject on that. Reject (`VALIDATION`) only if `|subtotalPaise + taxPaise − totalPaise| > 2`.
- Item `ratePaise = Math.round(rate * 100)`.

**Idempotency rules (must have tests):**
- Same key, same stay, already posted → `already_posted`, no new line.
- Same key, different stay → `KEY_USED_FOR_OTHER_STAY`, no new line.
- Double-clicked confirm / repeated IPC → exactly one `pos` line (unique index decides; second call returns `already_posted`).
- `failed` then retry → at most one line ever.
- Bill settled to another tender in POS after a failed posting → `retryPosting` returns `BILL_NOT_FINAL`/already settled and the posting moves to `withdrawn`.

---

## 11. Devices, OCR and privacy

### 11.1 Webcam

- Renderer `navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 } })`. Works in Electron with no native code.
- **Check `session.setPermissionRequestHandler` / `setPermissionCheckHandler` in `electron/main.js`.** If the app restricts permissions, `media` (video only) must be allowed for the app's own origin, otherwise the camera silently fails. That's a small main-process change; in the separate project add it to the harness and list it in the merge checklist (§19 step 2).
- Camera picker in settings (`enumerateDevices`), remembered per PC.
- Capture to an in-memory JPEG (quality 0.85). Handle: permission denied, no device, device busy, device unplugged mid-capture — each maps to the "Camera unavailable" state.
- File upload alternative (JPG/PNG ≤ 10 MB).

### 11.2 OCR

- Behind an interface so the engine can change and a **mock** ships first:
  ```ts
  interface OcrProvider { read(image: Blob, docType: DocType): Promise<OcrResult> }
  type OcrResult =
    | { ok: true; fields: Partial<Record<FieldKey, { value: string; confidence: 'clear'|'check'|'not_found' }>>; blurry: boolean }
    | { ok: false; reason: 'unrecognised_document' | 'no_text' | 'engine_error' };
  ```
- Engine: **Tesseract.js in the renderer** (Phase 7). Offline requirements, all mandatory:
  - Bundle the worker, core (WASM) and `eng.traineddata` under `assets/` and set `workerPath`, `corePath` and `langPath` to local files. By default Tesseract.js downloads these from a CDN, which fails at the hotel and must never happen.
  - Create one worker on first use and reuse it. Terminate it when leaving the check-in flow.
  - Run OCR on a downscaled grayscale crop of the card area (≈1000 px wide) for speed.
- Field parsing per document type uses regex + layout heuristics (name line, `DOB`, DL patterns like `MH12…`, passport MRZ lines). Confidence = Tesseract word confidence (`clear` ≥ 85, `check` 60–84, below that treat as `check` with empty suggestion), combined with parse strength.
- Blur detection: variance of Laplacian on the grayscale image below a threshold → `blurry: true`; downgrade all `clear` to `check`.
- Never auto-advance. Staff confirmation is always required.
- Test only with **specimen/fake documents**. Never commit a real ID image.

### 11.3 Privacy and security requirements

| Area | Requirement |
|---|---|
| Aadhaar | Never store the full number. Mask on screen as `XXXX XXXX 1234` from OCR output onwards. Store `number_last4` only; `number_cipher` must be NULL. |
| Other IDs | Store last 4 in clear; full number only encrypted (`number_cipher`) and only if decision D-2 says to keep it; default: don't. |
| ID images | Default **not kept**: image lives in memory only and is discarded after check-in. If kept: AES-256-GCM encrypted file under `<dbDir>/lodging-id/`, key protected with Electron `safeStorage` (DPAPI on Windows); path in DB; auto-deleted per retention setting by a daily main-process job. |
| Viewing images | `guest.view_id_image` only; reason required; audit `guest.id_image_viewed` (sensitive); image never cached to disk unencrypted; hidden when navigating away. |
| Masking in lists | Reception sees masked mobile (`90••• •1021`) and hidden address for guests not in house. |
| Drafts | No images, no full ID numbers in `lodging_checkin_drafts`. |
| Logs | No guest PII in application logs or crash reports (IDs and codes only). |
| Claims | UI and docs never say "verified", "authenticated" or "KYC". Use "compared with the original document". |
| Retention | Configurable; legal periods not decided by the app (D-2). |
| Backups | Lodging tables included in the POS backup; encrypted image folder included only if backup encryption exists. |

---

## 12. Printing and audit

### 12.1 Documents

| Document | Paper | How it prints | When | Content |
|---|---|---|---|---|
| Registration card | A5 (or A4 half) | `docExport.js` `previewHtml` (print preview window with Print/zoom) | After check-in (auto-open if setting on) / on demand | §9 screen 11 |
| Payment / advance receipt | 80 mm thermal | `ticketPrint.js` (silent print, chosen printer) | After each payment | Property, ADVANCE/RECEIPT, receipt no, date time, guest, room, stay, amount received, mode, ref, received by, footer |
| Final bill / invoice | A4 | `docExport.js` `previewHtml`; PDF via `docs:pdf` | At checkout / on demand | §9 screen 23 layout + invoice no; tax lines split CGST/SGST if required (D-6) |
| Bill preview | Screen only | — | Checkout review | Same as final bill, titled BILL PREVIEW, no invoice no |

- Reuse `ticketPrint.js` and `docExport.js` **unchanged**. Lodging only supplies HTML templates (in `src/components/lodging/print/`) and calls the existing IPC.
- Print failure → error toast "Couldn't print {doc}. The reception printer is offline. Check paper and power, then retry." with **Retry**. The action that triggered printing is **never** rolled back because printing failed.

### 12.2 Audit events (minimum set)

| Action code | Summary example | Sensitive |
|---|---|:-:|
| `stay.checked_in` | Vikram Joshi → Room 204 · from R-2195 · S-1046 | |
| `stay.checked_out` | Meenal Kale · Room 103 · S-1040 settled · room → Dirty | |
| `stay.checkout_exception` | S-1036 checked out with ₹500 due · reason | |
| `stay.departure_changed` | S-1046 · 7 Oct → 8 Oct | |
| `stay.rate_override` | S-1047 rate ₹1,800 → ₹1,500 · Corporate rate | |
| `folio.payment` | ₹1,000 Cash · S-1047 · RCP-5541 | |
| `folio.refund` | ₹1,110 UPI · S-1046 | |
| `folio.extra` | S-1042 +₹400 Extra mattress | |
| `folio.adjustment` | S-1036 −₹500 Goodwill discount · reason | |
| `pos.posting_queued` / `pos.posted` / `pos.failed` / `pos.withdrawn` | HBD-R-24851 ₹305 → Room 105 | |
| `pos.reversed` | HBD-R-24701 ₹557 on S-1039 · reason | |
| `reservation.created/edited/cancelled/no_show/overbooked` | R-2214 Deepak Jadhav · 10–12 Oct · Room 205 | |
| `reservation.deposit` | R-2207 ₹1,000 UPI | |
| `room.note`, `room.out_of_service`, `room.returned_to_service` | Room 104 · geyser repair | |
| `hk.started`, `hk.ready`, `hk.marked_dirty` | Room 203 · Kavita | |
| `guest.id_image_viewed` | Sandeep Patil · S-1042 · reason | ✔ |
| `guest.id_image_stored` / `guest.id_image_deleted` | … | ✔ |
| `settings.retention_changed` | none → until_checkout | ✔ |
| `settings.permission_changed` | Discounts · Reception → allowed | ✔ |
| `tariff.changed`, `tax.changed`, `room.type_changed`, `settings.property_changed` | Family Suite ₹2,600 → ₹2,800 | |

---

## 13. Non-functional requirements

| Area | Requirement |
|---|---|
| Performance | Room board < 300 ms; folio with 200 lines < 300 ms; search results < 150 ms per keystroke; check-in confirm < 1 s. |
| Offline | No internet needed for any feature. |
| Reliability | All money/status writes transactional. App crash mid-check-in loses nothing (draft). Night audit catch-up on start. |
| Data integrity | Constraints in §5 enforced at DB level, not only in UI. Startup self-check runs the invariants in §15.1 and shows a red banner + audit entry if any fails. |
| Display | 1366×768 baseline and 1920×1080; Windows scaling 100–150%. |
| Accessibility | Full keyboard operation, visible focus, labels on every control, contrast ≥ 4.5:1 for text, colour never the only signal. |
| i18n | All strings as `lodging.*` keys in `src/i18n` (`en` + `mr`); English v1; Marathi later (D-12). Numbers/dates via `en-IN` and `date-fns`. |
| Security | Role and `lodging_enabled` checks in every IPC handler (UI checks are cosmetic). Session/PIN timeout follows POS. |
| Backup/restore | Covered by POS `backup:create` (same DB file); encrypted ID image folder included only if it sits under `<dbDir>`; restore tested on a scratch copy in Phase 9. |
| Testing | Unit tests for domain (money, dates, availability, folio, posting idempotency, validation); integration tests per service command; E2E for the six journeys in §15.2. |
| Logging | Structured logs without PII; error IDs shown in error toasts for support. |

---

## 14. Build plan (phases and gates)

Each phase ends with: tests green, harness runs, phase acceptance checks pass, short `CHANGELOG` entry, commit on branch `lodging`. Compare every screen visually against the mockup at 1366×768.

| Phase | Scope | Acceptance (must all pass) |
|---|---|---|
| **0 · Recon** | **Done.** Answers in §4.1. | — |
| **1 · Foundation** | Electron + Vite + React JSX + Tailwind + sql.js harness mirroring the app (§4.6); scratch DB loader; `applyLodgingMigration` (§5); `LodgingSetupService.enable()` + seeding; money/date helpers; sequences; AuditService; PermissionService (matrix in `lodging_settings`, checked in IPC); `lodging_enabled` gate; copied `ui` components; lodging tokens in Tailwind; bundled fonts; base lodging components (§8.4); shell (sidebar group, top bar, status bar, toasts, modal, drawer); DB-error banner; `saveDb()` after every commit. | Migration runs twice without error; 13 rooms after enable, still 13 after enabling again; append-only triggers reject UPDATE/DELETE; IPC refuses calls when `lodging_enabled='0'`; component gallery matches the mockup's "Design system". |
| **2 · Rooms & housekeeping** | Screens 01 (rooms parts), 02, 03, 26, 27, 29 (rooms/tariffs), room notes, OOS flow, derived occupancy. | Filters and counts correct; OOS blocked when in house; checklist gate on "Mark ready". |
| **3 · Check-in & folio** | Screens 05, 06, 09, 10, 11 with **manual ID entry** (07/08 stubbed to manual), draft persistence, 12, 13, 22, night audit job (main process), extras, adjustments, refunds, extend stay. | T-01…T-12 pass; worked example §7.6 reproduces exactly. |
| **4 · Checkout & printing** | Screens 23, 24, 25, invoice numbering, receipts, registration card, final bill via `ticketPrint.js` / `docExport.js`, print failure handling. | T-13…T-18 pass; printed docs match previews. |
| **5 · Reservations & guests** | Screens 14, 15, 16, 17, deposits, transfer at check-in, cancel/no-show, type-level availability. | T-19…T-23 pass. |
| **6 · POS integration (lodging side)** | `PostingService` with `post()` and `postInTransaction()` / `reverseInTransaction()`; Screens 18–21 in Lodging; the Find-stay and Confirm dialogs as shared components ready for the POS pay modal. In the harness, simulate `completePayment` with a stub that uses the exact transaction pattern in §10.2 against a scratch DB copy with real bills. **Do not edit `hotelbardost-app` here.** | T-24…T-30 pass against the stub, including double-click and float-rounding cases. |
| **7 · Camera & OCR** | Screens 07–08 real camera, mock OcrProvider then Tesseract.js with bundled assets, blur detection, all failure states, image retention + encryption + deletion job. | T-31…T-35 pass with specimen cards; works with network disabled. |
| **8 · Admin & reports** | Screens 04 (palette), 28 (+ exports), 30, 31, 32, permission enforcement audit. | T-36…T-40 pass. |
| **9 · Hardening** | Startup invariant check, backup/restore drill on a scratch copy, performance pass, keyboard pass, `lodging.*` i18n keys complete in `en` (Marathi file stubbed), demo data reset. | §15.1 invariants pass on a 90-day simulated dataset; all journeys in §15.2 pass end to end in the harness. |
| **10 · Merge** | Follow §19 in `hotelbardost-app` on a branch. Land the §10.3 POS commit separately. | §19 checklist complete; POS regression on Prince's DB copy unchanged; T-24…T-30 re-run against the real `completePayment`; Deepali enabled on a copy first, then live. |

---

## 15. Acceptance tests

### 15.1 Invariants (must hold after every operation; run at startup and in tests)

1. Exactly the configured number of active rooms (13 at Hotel Deepali).
2. No room has more than one in-house stay.
3. No lead guest has more than one in-house stay.
4. For every stay, balance = Σ folio lines, and the last running balance equals it.
5. Every `pos_bill_id` appears in at most one posting; every posted posting has exactly one `pos` line; pending/failed/withdrawn postings have none.
6. No in-house room has `hk_status = 'oos'`.
7. Every stay checked out today has its room in `dirty`, `cleaning` or `ready` (unless re-occupied).
8. No two confirmed reservations assigned to the same room overlap; no confirmed assigned reservation overlaps an in-house stay of that room beyond today.
9. Every in-house stay has `room` lines for every night from arrival to `min(T, expected_departure − 1)` and none after.

### 15.2 End-to-end journeys

| # | Journey |
|---|---|
| J1 | Walk-in → Room 102 → ID by camera → OCR review → confirm → guest details → ₹1,000 advance → confirm → print reg card → POS bill HBD-R-24858 charged to 102 → folio shows it once → record payment → checkout → room Dirty → housekeeping cleans → room Ready and sellable. |
| J2 | Due-out guest with a **pending** POS posting → checkout blocked → Posting status → Check status → posted → balance updated → collect → checkout. |
| J3 | **Failed** posting → Retry → posted once → Retry again → `already_posted`, no second line. |
| J4 | Reservation guest paid ₹3,000, stays 1 night (₹1,890) → early checkout → refund ₹1,110 → balance 0 → checkout. |
| J5 | Reception tries discount, reversal, ID image, audit trail → blocked with "Manager only"; Manager does each → audit shows each, ID view marked sensitive. |
| J6 | Failure states: camera denied, blurry image, unsupported doc, OCR failure, printer offline, database not responding — each shows its designed state and nothing is half-saved. |

### 15.3 Test cases

| ID | Given | When | Then |
|---|---|---|---|
| T-01 | Room 102 vacant + ready | Check in 1 night ₹1,200 | Stay in_house; room occupied; folio = room ₹1,200 + GST ₹60 |
| T-02 | Room 103 vacant + dirty | Open check-in | 103 disabled "Not cleaned yet" |
| T-03 | Guest mobile already in house in 201 | Check in same mobile to 102 | Blocked with link to 201's stay; nothing saved |
| T-04 | Room 102 selected | Second user checks into 102 first, then first user confirms | First user gets "Something changed…"; DB unique index prevented 2 stays |
| T-05 | Adults 3, Standard max 2 | Pick 102 | Disabled "Max 2 guests" |
| T-06 | Rate changed to ₹1,000 | Continue without reason | Blocked "Give a reason for the changed rate." |
| T-07 | Advance > estimated total | Continue | Blocked with total in message |
| T-08 | UPI advance, no reference | Continue | Blocked "Enter the UPI reference." |
| T-09 | App closed during step 3 | Reopen app | Draft restored at step 3, values intact, no ID image |
| T-10 | Stay arrived 2 Oct, departs 5 Oct, PC off 3 Oct | App starts on 4 Oct | Nights 3 and 4 posted once each; running night audit again posts nothing |
| T-11 | Stay due out today, not checked out by 12:00 | Board | Overstay chip + dashboard attention; no automatic extra night |
| T-12 | Reception adds ₹400 extra; manager adds −₹500 adjustment with reason | View folio | Both lines with authors; adjustment > charges rejected |
| T-13 | Balance ₹557 | Confirm checkout | Disabled; collect ₹557 → enabled after key checkbox |
| T-14 | Balance ₹557 | Collect ₹600 at checkout | Blocked "That's more than the ₹557 owed." |
| T-15 | Click Confirm checkout twice fast | — | One checkout, one invoice number |
| T-16 | Checkout completes | — | Room dirty, departure task open, invoice no assigned, ID image deleted if retention = until_checkout |
| T-17 | Printer offline | Print receipt | Error toast with Retry; payment remains saved |
| T-18 | Manager exception checkout with ₹500 due | — | Reason required; stay closed; exception visible on success, reports and audit |
| T-19 | 202 reserved 6–8 Oct | New reservation 7–9 Oct in 202 | 202 disabled "Reserved 6–8 Oct (R-2211)" |
| T-20 | All Suites taken 6 Oct | Unassigned Suite reservation for 6 Oct | Blocked (type-level); manager override audited |
| T-21 | Reservation with ₹3,000 deposit | Check in | Folio has payment line "Advance · UPI (from R-…)" with original receipt; deposit linked |
| T-22 | Confirmed reservation | Cancel without reason | Blocked; with reason → cancelled, room released, event logged |
| T-23 | Reservation arriving tomorrow | Try check-in today | Check-in disabled "Check in on {date}" |
| T-24 | Bill finalised, stay in house | postPosCharge | posted; folio +total; POS bill settled ROOM |
| T-25 | Same key again | postPosCharge | already_posted; no new line |
| T-26 | Same key, other stay | postPosCharge | KEY_USED_FOR_OTHER_STAY |
| T-27 | Confirm double-clicked / IPC sent twice | — | Exactly 1 pos line, second returns already_posted |
| T-28 | Error inside the settlement transaction (e.g. payment insert throws) | completePayment with method room | Full rollback: no pos line, no room payment, bill still open; a `failed` posting row is visible in Posting status; retry posts once |
| T-29 | Order in preparation | Charge to room | Not offered |
| T-30 | Posted bill voided in POS | — | Reversal line −total, posting reversed, balance updated; void of a bill on a checked-out stay is blocked |
| T-41 | Bill total ₹566.99999 as REAL | Charge to room | Folio line = 56700 paise; no AMOUNT mismatch rejection |
| T-42 | Shift close after a ₹567 room charge | — | Cash/UPI/card collected unchanged; "Charged to rooms ₹567" shown separately; sales total includes it |
| T-43 | Payment recorded, app killed immediately | Reopen app | Payment and receipt present (saveDb ran after commit) |
| T-44 | Network disabled | Run OCR | Works; no CDN request attempted |
| T-31 | Camera denied | Open camera | "Camera unavailable" state; upload and manual still work |
| T-32 | Blurry specimen | Capture | Fields marked Check; blurry warning |
| T-33 | Aadhaar specimen | OCR | Number masked everywhere; DB has last4 only; cipher NULL |
| T-34 | Retention none | Complete check-in | No image file on disk anywhere |
| T-35 | Retention keep + manager views | — | Reason dialog; audit sensitive; image decrypted in memory only |
| T-36 | Ctrl K "201" | — | Room 201 and its in-house guest appear; Enter opens drawer |
| T-37 | Reports today | — | Occupancy, ADR, RevPAR, collections equal hand-calculated values from seed |
| T-38 | Reception opens audit trail | — | Empty state "Manager access only" |
| T-39 | Permission removed for Reception: payments | Reception records payment | Backend rejects even if UI is bypassed |
| T-40 | Tariff changed | Existing stay | Existing stay keeps old rate; new check-in uses new rate |

---

## 16. Open decisions (defaults the build uses until the owner decides)

| ID | Question | Build default |
|---|---|---|
| D-1 | Exact room numbers, types, rates, max occupancy for Hotel Deepali | Mockup values (§5.9), editable in settings |
| D-2 | Keep ID images at all? For how long? Keep full non-Aadhaar ID numbers? | Don't keep images; last 4 only |
| D-3 | Is checkout with unpaid balance ever allowed? Who follows up? | Manager exception with reason; flagged in reports |
| D-4 | ID capture for every adult or lead guest only? | Lead guest only; companions' names optional |
| D-5 | Cancellation / no-show policy for advances | Manual: note shown, staff record refund if any |
| D-6 | Correct GST rate(s) for room tariffs; CGST/SGST split on invoice; one invoice for room + restaurant or separate | Slab table with one 5% placeholder; restaurant shown as "as billed by POS"; confirm with accountant |
| D-7 | Receipt and invoice numbering formats and financial-year reset | `RCP-{n}` continuous; `INV/{FY}/{0000}` reset each FY |
| D-8 | What happens when a POS bill on a **closed** folio is voided | POS blocks the void; manager handles manually |
| D-9 | Room moves mid-stay | Not in v1; check out and check in again |
| D-10 | Housekeeping login: own accounts or shared tablet | Shared "Housekeeping" login limited to HK screens |
| D-11 | Group bookings (one guest, several rooms) | Not in v1; one lead guest per in-house stay |
| D-12 | Marathi UI for lodging in v1? | Strings extracted; translation in a later release |
| D-13 | Foreign-guest reporting process (if hosting foreign nationals) | Passport number captured; no form generation |
| D-14 | Credit limit before restaurant charges are blocked | None |
| D-15 | Night audit roll time | 00:05, plus catch-up on app start |
| D-16 | Can `users.role` hold `housekeeping` without a POS schema change? | If not, use a `cashier` user flagged HK-only in `lodging_settings` |
| D-17 | Are Deepali's restaurant cashiers and reception desk staff different people? | All `cashier` users get Reception permissions; if they differ, add per-user lodging access in the permission matrix |
| D-18 | Does the app's `saveDb()` save immediately and atomically? | Lodging forces a save after each money/status commit; atomic temp-file write proposed as a separate POS fix if missing |

Record every decision and its date in `docs/lodging/DECISIONS.md`.

---

## 17. Out of scope (v1)

OTA/channel manager · online payments · SMS/WhatsApp · guest app · multi-property · rate plans/seasons · room moves · group bookings · day-use · Form C/statutory forms · Aadhaar eKYC/authentication · inventory of minibar/amenities · loyalty · any change to POS orders, KOT, menu, stock, excise or POS reports.

---

## 18. Definition of done (whole module)

- All 32 screens built and visually matching the mockup at 1366×768 (minus prototype-only controls).
- All tests in §15 automated and passing; invariants pass on startup.
- §10.3 POS commit merged separately with owner sign-off; Prince's build and shift totals unchanged.
- Printed documents verified on the real thermal and A4 printers at Hotel Deepali.
- Camera + OCR verified on the real reception webcam with specimen cards.
- Open decisions D-1…D-18 either answered or explicitly accepted at their defaults by the owner.
- Pilot: one full week of parallel running (register book + app) with daily reconciliation of room count, folios and collections, zero mismatches on the last three days.

---

## 19. Merge-day checklist (into `hotelbardost-app`)

Do this on a branch, against **copies** of both client DBs first.

1. Copy `src/screens/lodging/`, `src/components/lodging/`, `src/lodging/domain/`, `src/i18n` lodging files, `services/lodging/`, `electron/ipc/lodging.js`, `electron/jobs/nightAudit.js`, `database/lodging-migrations.js`, `assets/fonts/` (lodging fonts), `assets/tessdata/`, `docs/lodging/`.
2. `electron/main.js`: call `registerLodgingHandlers(ipcMain)`; start the night-audit job after the DB loads; allow `media` (video) in the permission handler if one exists (§11.1). Merge the `window.api.lodging` block into `electron/preload.js`.
3. `database/db.js` `runMigrations`: add the next version calling `applyLodgingMigration(db)`.
4. `App.jsx` / `Sidebar`: add `/lodging/*` routes and the sidebar groups (Operations / Restaurant link / Management), all gated on `lodging_enabled`. Merge lodging tokens into `tailwind.config`.
5. Land the §10.3 POS commit separately: Charge to Room tender + void hook + day-close/report accounting for `method='room'`. Re-run T-24…T-30 against the real `completePayment`.
6. Regression on a **copy of Prince's DB**: migration runs, lodging hidden, POS totals and shift close unchanged.
7. On a **copy of Deepali's DB**: Settings → Enable lodging → confirm 13 rooms → run §15.1 invariants and journeys J1–J6.
8. Rebuild the installer. Install for Deepali, enable lodging on her live DB (back it up first). Prince build is unaffected (flag off).

Estimated merge effort: about half a day if §4.6 was followed exactly.
