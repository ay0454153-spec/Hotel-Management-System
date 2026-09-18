# Phase 4 — Commercial OUT-Path Audit

Audit of every code path capable of writing `stock_movements` rows, with focus on `movement_type='out'` and `reference_type='bill'`.

## Movement writers

| File | Function / Handler | Movement type | Reference type | During billing? | During KOT? | During Bar? | During purchase? | During inventory adj? |
|------|--------------------|---------------|----------------|-----------------|-------------|-------------|------------------|----------------------|
| `services/commercial/StockConsumptionService.js` | `consumeForBillItem` → `StockService.consumeFromCounter` | `out` | `bill` | **YES — the sale path** | no | no | no | no |
| `services/stock/StockService.js` | `consumeFromCounter` | `out` | caller-provided | only via StockConsumptionService | no | no | no | no |
| `services/stock/StockService.js` | `consumeFromStore` | `out` | caller-provided | no (reversal of `in` only) | no | no | no | no |
| `services/stock/StockService.js` | `addToStore` | `in` | caller-provided | no | no | no | yes (PurchaseService) | no |
| `services/stock/StockService.js` | `issueToCounter` | `issue_to_counter` | caller-provided | no | no | no | no | yes (manual transfer) |
| `services/stock/StockService.js` | `returnToStore` | `return_to_store` | caller-provided | no | no | no | no | yes (manual transfer) |
| `services/stock/StockService.js` | `adjustStock` | `adjustment` | caller-provided | no | no | no | no | yes (manual adjustment) |
| `services/commercial/ReversalService.js` | `reverseMovement` | `in`/`out`/`issue_to_counter`/`return_to_store` | `reversal` | no (Phase 5, not wired to IPC) | no | no | no | no |
| `services/commercial/PurchaseService.js` | `confirmPurchase` → `addToStore` | `in` | `purchase` | no | no | no | yes | no |
| `electron/ipc/kot.js` | `kot:updateStatus` → `'delivered'` | `out` | `kot` | no | **DORMANT — handler not registered** | no | no | no |
| `electron/ipc/bar.js` | `bar:updateStatus` → `'served'` | `out` | `bar_order` | no | no | **DORMANT — handler not registered** | no | no |
| `electron/ipc/purchases.js` | `purchases:create` / `purchases:updateStatus` | `in` | `purchase` | no | no | no | yes | no |
| `electron/ipc/inventory.js` | `inventory:adjust` | `in`/`out`/`adjustment` | none (NULL) | no | no | no | no | yes (manual adjustment) |
| `electron/ipc/inventory.js` | `inventory:issueToCounter` | `issue_to_counter` | `manual` | no | no | no | no | yes |
| `electron/ipc/inventory.js` | `inventory:returnToStore` | `return_to_store` | `manual` | no | no | no | no | yes |
| `electron/ipc/excise.js` | — | read-only (SELECT on stock_movements) | — | no | no | no | no | no |
| `electron/ipc/orders.js` | — | no stock_movements writes | — | no | no | no | no | no |

## Key findings

### 1. Single reachable commercial OUT path
The only code that can create a commercial `movement_type='out'` + `reference_type='bill'` movement during bill generation is:

```
BillingTransactionService.generateBill
  → StockConsumptionService.consumeForBillItem
    → StockService.consumeFromCounter (movement_type='out', reference_type='bill', reference_id=bill_id)
```

### 2. KOT/Bar deduction handlers are DORMANT
- `electron/ipc/kot.js` `kot:updateStatus` → `'delivered'` deducts `current_stock` and writes `movement_type='out', reference_type='kot'`.
- `electron/ipc/bar.js` `bar:updateStatus` → `'served'` deducts `counter_stock`/`current_stock` and writes `movement_type='out', reference_type='bar_order'`.
- **Neither `registerKotHandlers` nor `registerBarHandlers` is called in `electron/main.js`** (verified: `main.js` registers license, auth, menu, tables, orders, billing, inventory, purchases, reports, users, settings, backup, shifts, excise, help — no kot, no bar).
- **No renderer code calls `api.kot.*` or `api.bar.*`** (grep across `src/` returned zero matches).
- The preload exposes `kot`/`bar` APIs, but with no registered handlers the IPC channels are dead.

### 3. Double-deduction demonstration
Gate verification (`scripts/verify-phase4-gate.js`, Section C) on a clean DB:
- One liquor bill (2 items: 1 liquor + 1 food) → exactly **2** `stock_movements` rows.
- Both `movement_type='out'`, `reference_type='bill'`, `reference_id=bill_id`.
- **Zero** `reference_type='kot'` movements.
- **Zero** `reference_type='bar_order'` movements.
- Every `out` movement in the DB has `reference_type='bill'`.

### 4. Latent risk (documented, not a Phase 4 defect)
If `registerKotHandlers`/`registerBarHandlers` were ever registered in `main.js`, the KOT `'delivered'` and Bar `'served'` paths would deduct stock **independently of billing**, causing double-deduction (once at serve time, once at bill time). This must be guarded in Phase 5 (KOT/Bar redesign): either keep the handlers unregistered or strip their stock-deduction blocks before wiring them.

### 5. `inventory:adjust` manual OUT
`inventory:adjust` can write `movement_type='out'` with NULL `reference_type`/`reference_id`. This is a manual stock adjustment path (wastage, breakage), not a commercial sale. It does not run during billing and does not conflict with the V2 rule (it is not a sale consumption).

### 6. Purchase separation
All purchase paths (`purchases:create`, `purchases:updateStatus`, `PurchaseService.confirmPurchase`) write only `movement_type='in'` with `reference_type='purchase'`. No purchase path creates an `out` movement. Verified in gate Section E.

## Conclusion
Generating one liquor bill produces exactly one consumption per bill item, exactly one commercial OUT movement per consumed bill item, and no additional KOT or bar_order OUT movement. The V2 Foundation single-consumption rule holds for all currently reachable code paths.
