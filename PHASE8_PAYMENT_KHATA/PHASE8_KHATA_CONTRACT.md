# Phase 8 — Khata Contract

## Architecture (existing — preserved)
Khata is implemented through **bill fields**, not a separate ledger:
- `bills.khata_customer_name` — customer identity (string, no customer table)
- `bills.khata_status` — `pending` | `collected` | `cancelled` (Phase 8)
- `bills.grand_total` — **outstanding amount** (reduced by partial collections — V1 mechanism preserved)
- `bills.collected_at` / `collected_by` / `collection_method` — final collection metadata
- `payments` rows — **new in Phase 8**: one auditable row per collection

No customer table, no ledger table — none invented.

## Flow
```
generateBill(paymentMethod='khata') → khata_status='pending' (optional)
completePayment('khata') → paid_at set, order→paid, khata_status='pending' — NO payment row (credit sale)
collectKhata(amount) → payments row + grand_total -= amount (partial) or khata_status='collected' (full)
```

## Rules
- Collection requires `khata_status='pending'` (`NOT_KHATA_BILL` / `ALREADY_COLLECTED` / `BILL_VOIDED` otherwise).
- `amount > outstanding` → `PAYMENT_EXCEEDS_TOTAL` (V1 silently accepted — now rejected).
- `amount <= 0` / non-finite → `INVALID_AMOUNT`.
- Full collection sets `collected_at`/`collected_by`/`collection_method`.
- Every collection writes a `payments` row (`status='completed'`, `reference=customer name`) — auditable.

## Cancellation interaction
- Pending Khata + order `billed` (pre-finalization window) → cancellable; `khata_status→'cancelled'`, removed from outstanding.
- Khata with any recorded collection → `BILL_HAS_PAYMENTS` (collected money has no refund path).
- Finalized Khata (order `paid`) → `paid → cancelled` forbidden (Phase 3 contract).
