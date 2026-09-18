# Phase 6 Test Report

## Vitest — `tests/phase6.kot-bar-stock-safety.test.js` (19/19 pass)

| Case | Result |
|------|--------|
| A–F. KOT create/update/send/serve/cancel/repeats — zero stock effect, zero movements | PASS |
| G–K. Bar create/update/serve/cancel/repeats — zero stock effect, zero movements | PASS |
| L. KOT → bill: counter 20→18, one bill OUT, no kot movement | PASS |
| M. Bar → bill: counter 20→19.84 (2×60/750), one bill OUT, no bar movement | PASS |
| N. KOT+Bar → one bill: 2 OUT movements (1/item), stocks exact | PASS |
| O/P. no `kot`/`bar_order` movements exist | PASS |
| Q/R. bill movement `reference_type='bill'`, `reference_id=bill.id` | PASS |
| S. peg math (120/750=0.16) only at bill time | PASS |
| T/U/V/W. KOT/Bar never write current/store/counter stock | PASS |
| X. bill failure rolls back stock + movement | PASS |
| Y. insufficient counter stock prevents billing | PASS |
| Z. insufficient counter stock → KOT/Bar still deduct nothing | PASS |
| AA/AB. legacy negative stock + historical movements unchanged | PASS |
| AC. export/reload persistence | PASS |
| AD–AH. Phase 1/2/3/4/5 regressions | PASS |
| End-to-end: KOT+Bar ops → stock untouched → bill once → cancelBill | PASS |

## Boundary verification — `scripts/verify-phase6-stock-boundary.js` (26/26 pass)
- Source: no stock writes/consumption calls in `kot.js`/`bar.js`; `purchases.js` clean; `billing.js` uses `BillingTransactionService`; handlers unregistered in `main.js`; preload APIs preserved; zero renderer callers.
- Runtime (real `initDb`, isolated temp DB): KOT+Bar lifecycles → zero stock change, zero movements; bill → counter 20→18 food, 20→19.84 liquor, exactly 2 `out`/`bill` movements; no `kot`/`bar_order` movements.

## Full suite
`npx vitest run` → **149 passed, 10 failed** — all 10 pre-existing (missing `db.js` exports in `migration.test.js`/`backup.test.js`; V1 fixture anomalies in `invariants.test.js`). No Phase 6 regressions.
