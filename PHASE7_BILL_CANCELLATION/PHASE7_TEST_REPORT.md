# Phase 7 Test Report

## Vitest — `tests/phase7.bill-cancellation.test.js` (19/19 pass)

| Case | Result |
|------|--------|
| A. cancel reverses one stock movement | PASS |
| B. original movement untouched (out, is_reversal=0, no link) | PASS |
| C. reversal is_reversal=1 | PASS |
| D. reversal.related_movement_id = original.id | PASS |
| E. reversal_group_id populated | PASS |
| F. stock restored exactly (18 → 20) | PASS |
| G. liquor fractional 0.16 restored exactly | PASS |
| H. multi-item bill → 2 reversals, no aggregation | PASS |
| I. no duplicate reversal per original | PASS |
| J. double cancellation → ALREADY_CANCELLED, zero new movements | PASS |
| K. cancelled bill remains cancelled | PASS |
| L. injected reversal failure → full rollback (stock/order/movements) | PASS |
| M. missing original movement → cancellation aborted | PASS |
| N. already-reversed movement → no duplicate reversal | PASS |
| O. counter restored (not store) — StockService authoritative | PASS |
| P. billing IPC performs no direct stock mutation | PASS |
| Q. persistence after export/reload | PASS |
| R. table freed on cancel | PASS |
| S. paid_at + payments preserved | PASS |
| T. Khata fields preserved | PASS |
| U/V/W. Phase 4/5/6 regressions | PASS |
| End-to-end: 10 → 9.84 → cancel → 10.00 → double-cancel rejected | PASS |
| Sequential: 100 → −10 → −20 → +10 → +20 = 100, 4 linked movements | PASS |

## Boundary verification — `scripts/verify-phase7-bill-cancellation.js` (29/29 pass)
- Source: IPC delegates to service, no direct stock mutation; `cancelBill` uses `ReversalService` inside `_inTransaction`; bill `out` → `addToCounter`; KOT/Bar/purchases clean.
- Runtime (real `initDb`, isolated temp DB): bill → 9.84 → cancel → 10.00, original OUT immutable, reversal IN linked, double-cancel `ALREADY_CANCELLED`, persistence across close/reopen.

## Full suite
`npx vitest run` → **168 passed, 10 failed** — all 10 pre-existing (missing `db.js` exports in `migration.test.js`/`backup.test.js`; V1 fixture anomalies in `invariants.test.js`). Baseline was 149+10; +19 new Phase 7 tests, zero new failures.
