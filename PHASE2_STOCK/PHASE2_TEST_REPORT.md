# Phase 2 Test Report

## Test file

`tests/stock.service.test.js`

## Command

```bash
npx vitest run tests/stock.service.test.js
```

## Results

```
✓ tests/stock.service.test.js (21)
  ✓ StockService (21)
    ✓ A. consumeFromCounter succeeds and only consumes counter stock
    ✓ B. consumeFromCounter fails when counter stock insufficient and rolls back
    ✓ C. consumeFromCounter never uses store stock
    ✓ D. consumeFromCounter succeeds with exact counter stock
    ✓ E. zero quantity is rejected
    ✓ F. negative quantity is rejected
    ✓ G. missing inventory item is rejected
    ✓ H. addToStore increases store stock and creates one IN movement
    ✓ I. issueToCounter moves stock from store to counter and preserves logical total
    ✓ J. issueToCounter fails when store stock insufficient and rolls back
    ✓ K. returnToStore moves stock from counter to store and preserves logical total
    ✓ L. returnToStore fails when counter stock insufficient and rolls back
    ✓ M. adjustment positive works
    ✓ N. adjustment that would create negative stock fails and rolls back
    ✓ O. current_stock is never used as authoritative; logical stock is store+counter
    ✓ P. legacy negative opening balance is not silently normalized
    ✓ Q. movement failure rolls back stock mutation
    ✓ R. movement quantity exactly matches the stock delta
    ✓ S. multiple sequential operations produce correct final stock and ledger
    ✓ persistence: stock and movement survive export/reload
    ✓ legacy V1 stock movements remain untouched
```

21/21 passed.

## Invariants verified

1. Successful operations never create negative stock.
2. Failed operations create no stock movement.
3. Every successful mutation creates exactly one `stock_movements` row.
4. Logical stock always equals `store_stock + counter_stock`.
5. `current_stock` is never used as authoritative.
6. Store-to-counter transfer preserves logical total.
7. Counter-to-store transfer preserves logical total.
8. Consumption decreases logical total by exactly the consumed quantity.
9. `consumeFromCounter` never consumes `store_stock`.
10. Existing V1 stock movements are not modified.

## V1 compatibility

- `database/db.js` not modified in this phase
- No existing IPC handlers changed
- No production database accessed
- Historical negative `counter_stock` preserved and left untouched
- Historical `current_stock` mismatch preserved

## Production safety

All tests run against the in-memory V1 production-style fixture and isolated copies. No operation touches the production `samindra.db`.
