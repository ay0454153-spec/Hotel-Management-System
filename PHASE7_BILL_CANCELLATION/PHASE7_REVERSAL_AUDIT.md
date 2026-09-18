# Phase 7 — Reversal Writer Audit

## Single mechanism
All reversal creation flows through `ReversalService.reverseMovement` — the only writer of `is_reversal=1` / `related_movement_id` / `reversal_group_id`.

## Callers
| Caller | Movement reversed | Restore target | reference_type on reversal |
|--------|-------------------|----------------|---------------------------|
| `PurchaseService.cancelConfirmedPurchase` | `in`/`purchase` | store (`consumeFromStore`) | `purchase` |
| `BillingTransactionService.cancelBill` (Phase 7) | `out`/`bill` | **counter** (`addToCounter`) | `bill` |
| Direct (tests/manual) | any | routed by original type+ref | `reversal` (default) |

## Routing table (ReversalService)
| Original movement | Reversal action |
|-------------------|-----------------|
| `out` + `reference_type='bill'` | `addToCounter` → `in` |
| `out` + other ref | `addToStore` → `in` (legacy) |
| `in` | `consumeFromStore` → `out` |
| `issue_to_counter` | `returnToStore` |
| `return_to_store` | `issueToCounter` |
| `adjustment` | rejected (`CANNOT_REVERSE_ADJUSTMENT`) |
| `is_reversal=1` | rejected (`CANNOT_REVERSE_REVERSAL`) |

## Duplicate-reversal protection
`reverseMovement` counts existing `is_reversal=1` rows with `related_movement_id=<id>` and throws `ALREADY_REVERSED`. `cancelBill` additionally pre-validates every movement before mutating, so a partially-reversed bill aborts cleanly.

## Immutability
The original OUT row is never modified — verified by tests B and the runtime audit.
