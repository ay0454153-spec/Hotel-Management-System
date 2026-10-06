# BUILDER PREAMBLE — paste this to Claude BEFORE the PRD, at the start of the `hotelbardost-lodging` session

> This preamble **amends `LODGING-PRD.md` v1.1**. It contains facts verified against the
> real `hotelbardost-app` codebase that the PRD leaves open or states loosely.
> Where this preamble and the PRD disagree, **this preamble wins**.

---

## A. What you are building and where

- Project: **HotelBarDost Lodging** — new repo at `c:\Projects\Hotel bar dost\hotelbardost-lodging\`.
- `git init` → branch `lodging`. All work happens on that branch.
- It will be merged into `c:\Projects\Hotel bar dost\hotelbardost-app\` at the end (PRD §19). The sibling repo is readable at that path — use it as the reference implementation, **do not modify it**.
- Read order: **this preamble → `LODGING-PRD.md` v1.1 (binding spec) → mockup HTML (visuals) → `LODGING-STACK-ADDENDUM.md` §11 only** (verified facts; the rest of that file is superseded by the PRD).
- Copy `docs/lodging/` from the app repo into this repo on day 1 so the docs travel with the code.

## B. Corrections to PRD v1.1 (binding — fix these, don't "discover" them)

1. **`saveDb()` is debounced — use `flushDbNow()` after every money/status commit.**
   In `hotelbardost-app/database/db.js`, `saveDb()` only marks the DB dirty and schedules a flush
   (1500 ms debounce, 15 s max stale). A crash inside that window loses a committed payment
   (would fail T-43). `flushDbNow()` is exported, synchronous, and already atomic
   (writes `dbPath.tmp` then renames).
   → In your dev harness, implement `db()`/`saveDb()`/`flushDbNow()` shims with the **same
   signatures and debounced semantics** as the app, and have every lodging commit end with
   `flushDbNow()`. Update PRD §4.3.2 in your copy of the docs accordingly.
2. **D-16 is resolved: `users.role` HAS a CHECK constraint**
   (`CHECK(role IN ('owner','manager','cashier','kitchen','bar'))` in `database/schema.js`).
   A `housekeeping` role **cannot** exist without rebuilding `users` (a POS schema change —
   forbidden). → The housekeeping login is a **`cashier` user flagged `lodging_hk_only` in
   `lodging_settings`**. Build the permission check accordingly. Record D-16 as decided.
3. **`payments.method` has no CHECK constraint** — `method='room'` inserts cleanly.
   No POS schema change needed for the tender. (Remove any migration plan for it.)
4. **`bills.is_voided` exists** (phase1 migration) — that's the `reversePosCharge` hook point
   (PRD §10.3.2). Cancellation = `is_voided`/`status` path in `BillingTransactionService`.
5. **`PRAGMA foreign_keys = ON` is already set** in the app's `db.js`. Set it in your harness
   too — the §4.3.4 "enforce references in the service layer" fallback is not needed.
6. **Camera permission:** `electron/` currently has NO `setPermissionRequestHandler` /
   `setPermissionCheckHandler`. Default Electron behaviour applies. In your harness, add an
   explicit handler that allows `media` (video) so the Phase-7 camera work is deterministic;
   note it for merge step 2.
7. **Timestamps:** `datetime('now','localtime')` for all stored timestamps (app convention);
   business dates stay `'YYYY-MM-DD'` TEXT.

## C. Harness setup rules (Phase 1)

- Scratch DB only: copy `%APPDATA%\samindra\clients\deepali\samindra.db` → `dev-data\samindra.dev.db`,
  git-ignored. **Never open a live client DB path.** Keep real `bills`/`bill_items`/`payments`
  rows — Phase 6 tests need them.
- Mirror the app layout exactly (PRD §4.6): `src/screens/lodging/`, `src/components/lodging/`,
  `src/lodging/domain/`, `services/lodging/`, `electron/ipc/lodging.js`, `electron/jobs/nightAudit.js`,
  `database/lodging-migrations.js` exporting `applyLodgingMigration(db)`.
- **Copy `src/components/ui` (`Modal`, `Button`, `Select`, `Input`, `TopBar`, `EmptyState`,
  `ConfirmDialog`, `toast`) from `hotelbardost-app` unchanged** — same names and props, so merge
  is import-path edits only. Also copy `date-fns` usage conventions.
- Plain JS only: CommonJS in `electron/` + `services/`, ESM JSX in `src/`. **No TypeScript,
  no Tauri, no LAN/HTTP layer, no cloud anything.**
- `LodgingSetupService.enable()` owns seeding (13 rooms §5.9) — the migration creates schema only.
- `lodging_enabled` gate lives in `lodging_settings`; every IPC handler checks it first
  (`{status:'rejected', code:'LODGING_DISABLED'}`).

## D. Working rules

- Follow PRD §14 phases in order; **Phase 1 only** in the first pass, then stop and report.
- Every phase ends: tests green + harness runs + acceptance criteria met + CHANGELOG entry + commit.
- Note every PRD↔codebase conflict in `docs/lodging/DECISIONS.md` with a date.
- Test framework: use **Vitest** (matches Vite stack) for domain/service tests run against an
  in-memory sql.js DB with `applyLodgingMigration` applied.
- Fonts: Schibsted Grotesk, Instrument Sans, IBM Plex Mono — download woff2 once, bundle in
  `assets/fonts/`, never link Google Fonts.
- If you need a POS-side behavior to test against (Phase 6), stub `completePayment` with the
  exact transaction pattern in PRD §10.2 — do not edit the app repo.

## E. First task (Phase 1 acceptance)

When done, report: (1) file tree created, (2) how to run the harness, (3) output of
`applyLodgingMigration` run twice + `enable()` run twice (must stay at 13 rooms),
(4) append-only trigger rejection proof, (5) any PRD conflicts found.
