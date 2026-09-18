# Phase 8 Exit Report — Atomic Payment + Khata + Bill Financial State

## Status: **PHASE 8 PASS**

## Files created
- `tests/phase8.payment-khata.test.js` — 22 tests (A–AA + end-to-end + Khata e2e)
- `scripts/verify-phase8-payment-boundary.js` — 41-check source+runtime+persistence audit
- `PHASE8_PAYMENT_KHATA/` — 7 docs

## Files modified
- `services/commercial/PaymentService.js` — `payBill` accepts `orderId`; added atomic `collectKhata`
- `services/commercial/BillingTransactionService.js` — added `completePayment`; `cancelBill` gains `BILL_HAS_PAYMENTS` guard, `khata_status='pending'→'cancelled'`, `is_voided=1`
- `services/commercial/domain-errors.js` — `alreadyCollected`
- `electron/ipc/billing.js` — `billing:completePayment` + `billing:collectKhata` delegate to services
- `tests/phase7.bill-cancellation.test.js` — test T updated (khata pending→cancelled contract)

No schema/migration changes. No stock/purchase/KOT/Bar changes.

## 1. Existing payment architecture
V1 `billing:completePayment` set order/bill/table state but never wrote a `payments` row — the table was backfill-only. `PaymentService` (Phase 3) was dormant.

## 2. Payment state machine
`unpaid → paid` via payments coverage; `billed → paid` on order; `paid` terminal; `cancelled`/`voided` cannot be paid.

## 3. Payment transaction boundary
Single `_inTransaction`: validate → record payment (or khata fields) → order→paid → table release. Any failure rolls back all (test J).

## 4. Duplicate payment protection
`wasAlreadyPaid` → idempotent success, zero new rows; `payBill` throws `BILL_ALREADY_PAID` at full coverage.

## 5. Amount integrity
Amount = `grand_total − completed` (immutable bill snapshot). Overpayment → `PAYMENT_EXCEEDS_TOTAL`. No recalculation from menu/inventory/tax.

## 6. paid_at behavior
NULL at generation; set only at payment. Khata: marks finalization (V1 semantics); cash/upi/card: marks money received.

## 7. Stock/payment separation
Zero stock writes/calls in payment paths — source + runtime verified.

## 8. Existing Khata architecture
Bill-field model (no ledger): `khata_customer_name`, `khata_status`, `grand_total` as outstanding, `collected_*`. Preserved — no new tables.

## 9. Khata collection behavior
Atomic `collectKhata`: pending guard, auditable `payments` row per collection, over/double-collection rejected, `grand_total` reduction preserved.

## 10. Cancellation + Khata
Pending Khata (order `billed`) → cancellable, `khata_status→'cancelled'`, outstanding removed. Any recorded collection → `BILL_HAS_PAYMENTS`. Finalized (order `paid`) → forbidden.

## 11. bills.is_voided investigation
Was dead data (dormant writers/readers only). Now live via `PaymentService`; set atomically on cancel — `order=cancelled` ⇔ `is_voided=1` consistent for Phase 8+ cancellations.

## 12. Paid-bill cancellation boundary
`paid → cancelled` forbidden — preserved (Phase 3 contract). No refunds implemented.

## 13. Persistence
Payments, khata status, order status, stock — all verified across export/reload.

## 14. Payment writer audit
`payBill` (cash/upi/card) + `collectKhata` (khata) + dormant `refundPayment` — the only `payments` writers besides the Phase 1 backfill.

## 15. Khata writer audit
`collectKhata` is the sole collection writer; `cancelBill` only flips `pending→cancelled`.

## 16. Regression results
190 pass / 10 fail — all pre-existing. Phase 7 test T updated for the intentional khata-cancel contract change.

## 17. Phase 8 tests
22/22 pass.

## 18. Electron verification
41/41 — real `initDb`, isolated temp DB, full bill→pay→khata→reload cycle.

## 19. Production DB safety
`%APPDATA%\samindra\samindra.db` last write 16 Sep 14:06 — before all Phase 8 work. All tests/scripts isolated.

## 20. Remaining risks
- `getBillState` reports pending Khata as `unpaid`/`partially_paid` (payments sum < total) vs V1 `paid_at` marker — documented divergence, correct money accounting.
- `grand_total` doubles as outstanding for Khata bills — historical totals are overwritten by partial collections (V1 mechanism preserved; original total recoverable via payments sum + remaining).
- `completePayment` legacy fallback raw-updates orders in non-domain states — permissive V1 contract preserved.
- No refund path — paid bills and collected Khata are terminal.

## Final status: **PHASE 8 PASS**
