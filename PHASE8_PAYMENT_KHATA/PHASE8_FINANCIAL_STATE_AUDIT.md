# Phase 8 — Financial State Audit

## bills.is_voided investigation
- **Writers**: `BillService.voidBill` (dormant) → now also `BillingTransactionService.cancelBill` (Phase 8).
- **Readers**: `PaymentService.getBillState`/`payBill`, `BillService.getBillState`/`canReceivePayment`/`canBeVoided`.
- **Verdict**: was dead data in the live path (no live writer/reader). Phase 8 made `PaymentService` live, so `is_voided` is now the persisted bill-level cancellation marker — set atomically inside `cancelBill`. `order.status='cancelled'` remains the order-level marker; both are now consistent (`order=cancelled` ⇔ `is_voided=1` for Phase 8+ cancellations).

## payments table
- Schema (Phase 1): `id, bill_id, order_id, amount, method, reference, status, created_at, completed_at, collected_by`.
- **Writers**: Phase 1 backfill, `PaymentService.payBill`, `PaymentService.collectKhata`, `PaymentService.refundPayment` (dormant).
- **Readers**: `PaymentService`/`BillService` state derivation, `cancelBill` BILL_HAS_PAYMENTS guard.
- Before Phase 8 the live path wrote **zero** rows — now every cash/upi/card payment and every Khata collection is recorded.

## Financial state derivation
| Marker | Meaning | Set by |
|--------|---------|--------|
| `bills.paid_at` | bill finalized (money received OR khata credit granted) | `payBill` / `completePayment` |
| `orders.status='paid'` | order settled | `completePayment` |
| `payments` sum | money actually received | `payBill` / `collectKhata` |
| `bills.khata_status` | credit lifecycle | `generateBill`/`completePayment`/`collectKhata`/`cancelBill` |
| `bills.is_voided` | bill cancelled | `cancelBill` |

## Known divergence (documented, not a regression)
`PaymentService.getBillState` derives `paid` from payments sum. A pending Khata bill has `paid_at` set but payments sum < grand_total → reports `unpaid`/`partially_paid`. This is *correct* money accounting (credit not yet collected) but differs from the V1 `paid_at` marker. Historical backfilled Khata bills already carry a full payment row, so they report `paid`.
