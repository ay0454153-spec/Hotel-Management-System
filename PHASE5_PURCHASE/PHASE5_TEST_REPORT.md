# Phase 5 Test Report

## Vitest — `tests/phase5.purchase.test.js` (28/28 pass)

| Case | Result |
|------|--------|
| A. draft confirmation succeeds | PASS |
| B/C/D. store_stock +, counter unchanged, logical correct | PASS |
| E. current_stock not used (999 stays 999) | PASS |
| F. exactly one IN movement per item (ref=purchase.id, purchase_item_id set) | PASS |
| G. N items → N linked IN movements | PASS |
| H. double-confirm rejected, no 2nd movement/stock | PASS |
| I. cancelled → confirm rejected (ALREADY_CANCELLED) | PASS |
| J/K/L. NaN / zero / negative quantity rejected, stays draft | PASS |
| M. dangling inventory_item_id rejects whole purchase | PASS |
| N. item B failure rolls back item A (stock + movements + status) | PASS |
| O. movement-insert failure rolls back stock | PASS |
| P. post-mutation failure rolls back movement | PASS |
| Q–V. cancel restores stock; original IN untouched; OUT reversal, is_reversal=1, related_movement_id, reversal_group_id | PASS |
| W. double-cancel rejected (ALREADY_CANCELLED), no 2nd reversal | PASS |
| X/Y/Z. insufficient-stock cancel fails; stays confirmed; no reversal | PASS |
| AA. multi-item cancel atomic (B fails → A,C untouched) | PASS |
| AB. confirmed purchase delete → CANNOT_DELETE_NON_DRAFT | PASS |
| AC. cancelled purchase delete blocked; history preserved | PASS |
| draft delete allowed | PASS |
| AD. legacy confirmed purchase unchanged by new ops | PASS |
| AE/AF. current_stock mismatch + negative counter_stock preserved | PASS |
| AG. export/reload persistence (confirm + cancel) | PASS |
| AH. Phase 1 regression (V2 tables + historical counts) | PASS |
| AI. Phase 2 regression (consumeFromCounter) | PASS |
| AJ. Phase 3 regression (generic reversal) | PASS |
| AK. Phase 4 regression (billing OUT unaffected by purchase IN) | PASS |

## Electron-path — `scripts/verify-phase5-electron.js` (26/26 pass)
Real `initDb` (migrations 1–18) on isolated temp DB: schema_version=18, `cancelled` CHECK present, `purchase_item_id` column present, confirm/cancel/double-confirm/double-cancel/negative-stock/delete-guard all verified.

## Full suite
`npx vitest run` → **130 passed, 10 failed** — all 10 are the pre-existing Phase 4-gate failures (missing `db.js` exports in `migration.test.js`/`backup.test.js`; V1 data anomalies in `invariants.test.js`). No new failures introduced by Phase 5.
