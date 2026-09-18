# Phase 5 Plan — Atomic Purchase + Stock Integration

## Objective
Replace the V1 purchase stock mutation path with the V2 `PurchaseService` → `StockService` architecture. Purchase confirmation and cancellation become atomic, store-authoritative, and reversal-safe.

## Scope (authorized)
- Purchase IPC integration (`electron/ipc/purchases.js`)
- `PurchaseService` runtime implementation (confirm, cancel, delete guard)
- `StockService` integration (`purchase_item_id` linkage)
- `ReversalService` reuse for purchase cancellation
- Migration 18: `purchases.status` CHECK gains `'cancelled'`; `stock_movements.purchase_item_id` added
- Purchase tests + docs + regression

## Out of scope
Billing, payment, auth, PIN, KOT, Bar, recipes, UPI/QR, cloud, realtime, mobile, CRM, loyalty, P&L, advanced excise, UI/branding redesign, multi-terminal, auto-update.

## Non-negotiables
- Purchases add to `store_stock` only; never `counter_stock`; `current_stock` never authoritative.
- One outer transaction per confirm/cancel; no nested BEGIN/COMMIT.
- `reference_type='purchase'`, `reference_id=purchase.id`, `purchase_item_id=purchase_items.id`.
- Cancellation = full reversal only; original IN movement untouched; reversal row `is_reversal=1, related_movement_id=original.id, reversal_group_id` set.
- Cancellation fails atomically if reversal would make `store_stock` negative.
- Only `draft` purchases are hard-deletable.
- Legacy purchase + legacy anomalies preserved untouched.

## Tasks
1. Migration 18 (schema rebuild + linkage column).
2. `StockService` `purchaseItemId` support.
3. `ReversalService` reference overrides.
4. `PurchaseService` confirm/cancel/delete.
5. IPC rewiring.
6. Tests A–AK.
7. Docs + gate.
