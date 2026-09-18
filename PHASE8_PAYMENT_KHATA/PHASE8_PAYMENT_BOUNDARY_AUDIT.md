# Phase 8 — Payment Boundary Audit

## Payment writers (post-Phase 8)
| Path | Writes | Stock? |
|------|--------|--------|
| `billing:completePayment` → `BillingTransactionService.completePayment` | `payments` row (non-khata), `bills.paid_at`/`payment_method`/khata fields, `orders.status`, `tables.status` | **none** |
| `billing:collectKhata` → `PaymentService.collectKhata` | `payments` row, `bills.grand_total`/`khata_status`/collection fields | **none** |
| `PaymentService.refundPayment` (dormant) | `payments` refund row, `bills.paid_at` | **none** |

## Stock/payment separation — verified
- `PaymentService` source: zero `inventory_items`/`stock_movements` writes, zero StockService calls.
- `billing:completePayment`/`collectKhata` handler bodies: zero stock writes, zero direct `payments`/`bills` writes.
- Runtime: payment produces zero new `stock_movements`; `counter_stock`/`store_stock` byte-identical before/after.

## Khata collection writers
Single writer: `PaymentService.collectKhata`. No other code path mutates `khata_status`/`collected_*`/`grand_total` for collections. `cancelBill` sets `khata_status='cancelled'` only for pending bills (cancellation, not collection).

## Cancellation/payment boundary
- `cancelBill` rejects bills with completed payments (`BILL_HAS_PAYMENTS`).
- `paid → cancelled` forbidden (Phase 3 contract, unchanged).
- Cancelled bills cannot be paid (`is_voided` → `BILL_VOIDED`; cancelled order → `ALREADY_CANCELLED`).

## Boundary proof (scripts/verify-phase8-payment-boundary.js)
41/41 checks: source inspection + isolated real-initDb runtime + persistence across reload.
