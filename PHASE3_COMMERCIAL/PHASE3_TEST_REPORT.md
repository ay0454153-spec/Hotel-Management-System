# Phase 3 — Commercial Domain Test Report

## Command
```bash
npx vitest run tests/phase1.migration.test.js tests/stock.service.test.js tests/phase3.commercial-domain.test.js
```

## Results
```
Test Files  3 passed (3)
Tests  66 passed (66)
```

## Phase 3 Test Coverage
- A. Legal order transitions
- B. Illegal order transitions
- C. Bill state transitions
- D. Bill cannot receive payment when voided
- E. Bill cannot be paid twice
- F. Payment cannot exceed bill total
- G. Bill item snapshot immutability
- H. Liquor consumption calculation (30ml, 60ml, 90ml, 180ml pegs)
- J. Invalid peg rejection
- K. Invalid bottle size rejection
- L. Zero quantity rejection
- M. Duplicate consumption rejection
- N. StockConsumptionService creates out movement linked to bill item
- O. Insufficient stock propagates failure
- P. Reversal contract preserves original and creates IN reversal
- Q. Double reversal rejection
- R. Original movement untouched after reversal
- S. Historical negative stock remains untouched
- T. `current_stock` is not authoritative
- U. Bill sequence contract
- V. Future bill number uniqueness
- W. Idempotency contract
- X. Purchase domain contract
- Y. V1 fixture remains readable
- Transaction failure atomicity
- Persistence through export/reload

## No Regressions
- Phase 1 migration tests: 8 passed
- Phase 2 stock service tests: 21 passed
