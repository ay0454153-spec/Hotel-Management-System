# Phase 6 Plan — KOT/Bar Stock-Consumption Safety Gate

## Objective
Make the invariant explicit and permanent: a commercial sale consumes stock **only** when `billing:generateBill` commits. KOT and Bar are operational workflows and must never consume stock.

## Invariant
```
billing:generateBill
  → BillingTransactionService.generateBill()
    → StockConsumptionService
      → StockService.consumeFromCounter()
        → stock_movements OUT (reference_type='bill')
```
is the ONLY commercial sale consumption path.

## Findings (forensic)
- `electron/ipc/kot.js` `kot:updateStatus` deducted `current_stock` + wrote `out`/`kot` movement on `delivered`.
- `electron/ipc/bar.js` `bar:updateStatus` deducted `counter_stock`+`current_stock` (peg math) + wrote `out`/`bar_order` movement on `served`.
- Both handlers **dormant**: `main.js` never calls `registerKotHandlers`/`registerBarHandlers`.
- Renderer has **zero** `api.kot.*`/`api.bar.*` callers; `KitchenOrders.jsx`/`BarOrders.jsx` use `billing.getKitchenHistory`/`getBarHistory` (read-only).
- `preload.js` exposes `api.kot.*`/`api.bar.*` — preserved for backward compat.

## Work performed
1. Removed KOT `delivered` stock-deduction block (deleted, not commented).
2. Removed Bar `served` peg-deduction block (deleted; return shape `lowCounterWarning`/`lowCounterItems` preserved as empty).
3. Tests A–AH + mandatory end-to-end.
4. `scripts/verify-phase6-stock-boundary.js` (source + runtime + movement audit).
5. Documentation.

## Out of scope
Billing redesign, purchases, payments, auth, PIN, recipes, new KOT/Bar UI, cloud, realtime, mobile, QR/UPI, CRM, loyalty, reporting/excise redesign, deployment.
