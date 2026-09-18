# PHASE 0.5 — Test Infrastructure Plan

> Phase-0 only. No packages installed, no source code modified.

## Current State

- `package.json` now has `test` and `test:watch` scripts.
- `package-lock.json` is present.
- `node_modules` is present.
- Vitest 2.1.9 is installed and runs.
- `npx vitest run tests/invariants.test.js` executes successfully.

## Resolved Dependencies

| Package | Installed Version | Source |
|---------|-------------------|--------|
| Node | v22.18.0 | system |
| npm | 10.9.3 | system |
| Electron | ^28.3.3 | package.json |
| Vite | ^5.4.21 (resolved from ^5.2.10) | package-lock.json |
| sql.js | 1.14.2 (resolved from ^1.8.0) | package-lock.json |
| Vitest | 2.1.9 | package-lock.json / package.json |

## Missing Dependencies Required to Test

To run any tests, the following are needed:

| Package | Type | Purpose | package.json change | package-lock change |
|---------|------|---------|---------------------|---------------------|
| `vitest` | dev | Test runner | add to `devDependencies` | new lockfile entries |
| `sql.js` is already in `dependencies` | — | DB engine for fixtures | already declared | lockfile entries |
| `cross-env` already present | — | env vars | already declared | already declared |

### NPM scripts required

```json
{
  "scripts": {
    "test": "vitest run",
    "test:watch": "vitest"
  }
}
```

### package.json `devDependencies` addition

```json
{
  "devDependencies": {
    "vitest": "^2.0.0"
  }
}
```

## Why This Is No Longer a STOP Condition

- The user explicitly authorized `npm install` and Vitest.
- `npm install` completed successfully.
- `package-lock.json` and `node_modules` are present.
- Vitest executes tests.
- `sql.js` resolved to `1.14.2` (from `^1.8.0`). Verify this is acceptable.

## Proposed Test Directory Structure

```
tests/
  fixtures/
    v1-production-style/
      fixture.sql
      README.md
    helpers.js
  unit/
    db.test.js
    billing.test.js
    inventory.test.js
    purchases.test.js
    auth.test.js
    excise.test.js
  invariants.test.js
```

## Invariant Test Design

The tests will be written as **Vitest** unit tests that create a fresh `sql.js` database from the V1 fixture, exercise the existing (and later V2) IPC handlers, and assert the invariants.

### Test fixture strategy

- `fresh-db` fixture: empty DB after migrations 1–16.
- `v1-production-style` fixture: synthetic data mirroring V1 states (see `tests/fixtures/v1-production-style/fixture.sql`).
- `old-production-copy` fixture: a sanitized copy of the actual production DB for migration tests (added after DB analysis is complete).

### Invariants to test

| # | Invariant | Expected in Foundation |
|----|-----------|------------------------|
| 1 | `store_stock >= 0` | pass after V2 inventory fix |
| 2 | `counter_stock >= 0` | pass after V2 inventory fix |
| 3 | `current_stock = store_stock + counter_stock` | pass after V2 stock model fix |
| 4 | Every commercial OUT has one originating reference | pass after V2 consumption service |
| 5 | Every reversal references one original movement | pass after V2 reversal service |
| 6 | Original OUT cannot be over-reversed | pass after V2 reversal service |
| 7 | Bill cannot be paid twice | pass after payment table/idempotency |
| 8 | Voided bill cannot receive payment | pass after bill state fix |
| 9 | Paid bill cannot be deleted | pass after soft-delete enforcement |
| 10 | Confirmed purchase cannot be hard-deleted | pass after purchase service |
| 11 | Cancelled purchase has reversal | pass after purchase service |
| 12 | One order item cannot generate multiple consumptions | pass after V2 consumption service |
| 13 | Bill numbers unique | pass after `bill_sequences` + UNIQUE |
| 14 | Payment total <= bill total | pass after payment service |
| 15 | Historical bills immutable | pass after bill snapshot fix |
| 16 | Renderer role/user_id not trusted | pass after auth middleware |
| 17 | No stock mutation outside StockService | pass after refactor |
| 18 | No sales OUT outside StockConsumptionService | pass after refactor |
| 19 | KOT serve does not consume stock | pass in Foundation |
| 20 | Bar serve does not consume stock | pass in Foundation |
| 21 | Foundation sales consume only counter_stock | pass in Foundation |
| 22 | Billing fails atomically on insufficient counter_stock | pass in Foundation |
| 23 | Voided bill numbers never reused | pass after `bill_sequences` fix |
| 24 | Regenerated bills get new numbers | pass after `bill_sequences` fix |

## Recommended First Test File

`tests/invariants.test.js` (skeleton created as `invariants.spec.md` for now because no runner is available).

## Action Required

**Authorize the following before Phase 0 can run tests:**

```sh
npm install --save-dev vitest
```

Then the existing `tests/*.test.js` files and the new `invariants.test.js` can be executed.
