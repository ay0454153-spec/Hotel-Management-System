# Phase 3 — Commercial Domain Foundation Plan

## Objective
Establish the V2 commercial domain foundation: orders, bills, bill item snapshots, payments, stock consumption, reversals, and purchases. This phase builds domain services and contracts only. No wiring into existing V1 IPC handlers, billing, purchase, KOT/Bar, UI, auth, PIN, or excise modules.

## Scope
### In Scope
- Domain error model (`services/commercial/domain-errors.js`)
- Shared base service (`services/commercial/BaseService.js`)
- `OrderService` with legal V2 state transitions
- `BillService` with state contract and `bill_sequences` numbering
- `BillItemSnapshotService` for immutable commercial snapshots
- `StockConsumptionService` that orchestrates `StockService` for bill items
- `PaymentService` with amount and state rules
- `ReversalService` for stock movement reversals
- `PurchaseService` for purchase confirmation/cancellation contract
- `IdempotencyService` for duplicate-request protection
- `BillingTransactionService` as the future atomic billing boundary (not wired)
- Comprehensive tests in `tests/phase3.commercial-domain.test.js`
- Documentation in `PHASE3_COMMERCIAL/`

### Out of Scope
- Modifying `billing:generateBill`, `billing:completePayment`, `billing:cancelBill`
- Modifying purchase IPC or runtime
- Modifying inventory IPC, KOT, Bar, UI, auth, PIN, excise
- Wiring Phase 3 services into existing V1 IPC handlers
- Phase 4 integration

## Relevant Files
- `services/commercial/BaseService.js`
- `services/commercial/domain-errors.js`
- `services/commercial/OrderService.js`
- `services/commercial/BillService.js`
- `services/commercial/BillItemSnapshotService.js`
- `services/commercial/StockConsumptionService.js`
- `services/commercial/PaymentService.js`
- `services/commercial/ReversalService.js`
- `services/commercial/PurchaseService.js`
- `services/commercial/IdempotencyService.js`
- `services/commercial/BillingTransactionService.js`
- `services/stock/StockService.js`
- `tests/phase3.commercial-domain.test.js`
- `database/phase1_foundation_migrations.js`

## Status
- Implemented and passing all tests.
