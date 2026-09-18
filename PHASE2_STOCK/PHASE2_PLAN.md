# Phase 2 Plan — Single Stock Authority

## Objective

Establish a safe, centralized StockService/domain module that later billing and purchase phases can use. Only the foundation is implemented; no wiring to billing, KOT, Bar, purchase, or UI.

## Scope

1. `services/stock/StockService.js` with the core V2 stock mutation operations.
2. All V2 stock mutations go through StockService.
3. Atomic transaction semantics (BEGIN / COMMIT / ROLLBACK).
4. Authoritative stock fields: `store_stock` and `counter_stock`.
5. Legacy `current_stock` compatibility.
6. Movement creation for every successful mutation.
7. Comprehensive `tests/stock.service.test.js`.

## Out of scope

- StockConsumptionService runtime behavior
- Billing integration (`generateBill`, `completePayment`, `cancelBill`)
- Purchase confirmation/cancellation
- KOT/Bar stock behavior
- UI changes
- Auth / PIN behavior
- Excise rewrite

## Authoritative stock model

```
logical_current_stock = store_stock + counter_stock
```

`current_stock` remains a legacy compatibility field and is never the source of truth for new V2 operations.

## Operations

- `consumeFromCounter()`
- `addToStore()`
- `issueToCounter()`
- `returnToStore()`
- `adjustStock()`
- `getLogicalStock()`

## Files

- `services/stock/StockService.js`
- `tests/stock.service.test.js`
- `PHASE2_STOCK/PHASE2_PLAN.md`
- `PHASE2_STOCK/PHASE2_STOCK_CONTRACT.md`
- `PHASE2_STOCK/PHASE2_TEST_REPORT.md`

## Status

All 21 StockService tests pass. No V1 handlers modified. No production DB touched.
