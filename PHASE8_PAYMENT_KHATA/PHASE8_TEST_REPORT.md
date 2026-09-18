# Phase 8 Test Report

## Vitest — `tests/phase8.payment-khata.test.js` (22/22 pass)

| Case | Result |
|------|--------|
| A. payment success (payments row, method, order_id) | PASS |
| B. invalid payment method rejected (INVALID_PAYMENT_METHOD) | PASS |
| C. full payment → order paid, table released | PASS |
| D. duplicate payment idempotent — no second row | PASS |
| E. order/payment state transition | PASS |
| F. paid_at set only at payment | PASS |
| G. payment persists across export/reload | PASS |
| H. payment does not modify stock | PASS |
| I. payment creates zero stock movements | PASS |
| J. injected order failure → full rollback, no orphan payment | PASS |
| K. payment on cancelled bill rejected (ALREADY_CANCELLED) | PASS |
| L. table/payment consistency | PASS |
| M. Khata bill: pending, no payment row, order paid | PASS |
| N. Khata outstanding = grand_total in summary | PASS |
| O. partial collection 400 → 600 outstanding, auditable | PASS |
| P. full collection → collected + metadata | PASS |
| Q. duplicate collection rejected (ALREADY_COLLECTED) | PASS |
| R. over-collection rejected (PAYMENT_EXCEEDS_TOTAL) | PASS |
| S. multiple Khata bills per customer independent | PASS |
| T. cancel pending Khata → cancelled + outstanding removed; collected → BILL_HAS_PAYMENTS | PASS |
| U. is_voided=1 on cancel; getBillState → voided | PASS |
| V. paid → cancelled forbidden | PASS |
| W–AA. Phase 7/6/5/4/3 regressions | PASS |
| End-to-end: ₹1000 bill → pay → stock/movements unchanged | PASS |
| Khata end-to-end: 400+600 → collected, persists across reload | PASS |

## Boundary verification — `scripts/verify-phase8-payment-boundary.js` (41/41 pass)
Source: IPC delegates to services, zero stock/payments/bills writes in handlers, `PaymentService` has zero stock calls, KOT/Bar/purchases clean, `cancelBill` guards intact.
Runtime (real `initDb`, isolated temp DB): bill → pay → payment row → paid_at → order paid → table released → stock unchanged → duplicate idempotent → paid→cancelled forbidden → khata pending → partial 400→600 → over-collection rejected → full collected → duplicate rejected → persistence across reload.

## Full suite
`npx vitest run` → **190 passed, 10 failed** — all 10 pre-existing (missing `db.js` exports in `migration.test.js`/`backup.test.js`; V1 fixture anomalies in `invariants.test.js`). Baseline 168+10; +22 new Phase 8 tests, zero new failures.
