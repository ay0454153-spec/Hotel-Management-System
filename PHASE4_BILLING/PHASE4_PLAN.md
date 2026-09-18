# Phase 4 Plan — Atomic Billing

## Objective
Replace the V1 `billing:generateBill` IPC handler with the V2 atomic commercial billing workflow. One billing action must equal one atomic commercial transaction: either the bill, bill items, stock consumption, order state, and table state all commit, or none do.

## Non-negotiable rules
- Stock consumption only via `BillingTransactionService` -> `StockConsumptionService` -> `StockService.consumeFromCounter()`.
- Only `counter_stock` is consumed. `store_stock` is never touched by sales.
- `billing:generateBill` must not set `paid_at`. Payment completion sets `paid_at`.
- `bill_items` must capture immutable snapshots.
- Bill numbering via `bill_sequences` with rollback-safe allocation.
- Idempotency key required to prevent duplicate billing.
- Printing is a post-commit side effect; print failure must not rollback the sale.

## Tasks
1. Inspect V1 `billing:generateBill`, `TablesPOS` caller, IPC registration, and Phase 3 services.
2. Update `BillService`, `StockConsumptionService`, `BillingTransactionService` for counter-only sale consumption.
3. Modify `billing:generateBill` IPC to use `BillingTransactionService`.
4. Create `tests/phase4.billing.test.js` covering success, rollback, idempotency, persistence, legacy data, double-deduction prevention.
5. Run full Vitest suite.
6. Run Electron test-database verification.
7. Create PHASE4_BILLING docs and audit.
8. Final git status, diff, and exit report.

## Out of scope
- Phase 5 features (cancelBill reversal workflow, purchase runtime replacement, auth/PIN changes, KOT/Bar redesign, UPI/QR, advanced excise, recipe/UI redesign, production deployment).
