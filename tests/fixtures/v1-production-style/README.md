# V1 Production-Style Fixture

> Synthetic, non-sensitive data used to test V1 → V2 migration and Foundation invariants.  
> No real customer, supplier, or personal data is included.

## Purpose

This fixture represents a realistic but sanitized V1 database state for testing:

- Fresh inventory with `store_stock` and `counter_stock`.
- Liquor inventory with `peg_size_ml` on menu items.
- Food menu items with inventory links.
- Open, billed, paid, and cancelled orders.
- Bills that demonstrate V1 `paid_at` / `order.status` ambiguity.
- Confirmed purchase with stock movements.
- Stock movements from `purchase`, `bill`, and (empty) `kot` / `bar_order`.

## Usage

When `node_modules` and `sql.js` are available, load `fixture.sql` into a `sql.js` database for tests.

```js
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const SQL = await initSqlJs({ locateFile: file => path.join('node_modules/sql.js/dist', file) });
const db = new SQL.Database(fs.readFileSync(path.join(__dirname, 'fixture.sql')));
// sqlite dump can be imported via sql.js only if stored as a database file,
// so this fixture is actually intended to be loaded as a raw `.db` or applied
// through the app's migration + seed path. The `.sql` file documents the data.
```

For Phase 0, this fixture is a **documented data contract** only.
