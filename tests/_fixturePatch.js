// tests/_fixturePatch.js
// Column patch for the v1-production-style fixture DB. The fixture predates
// dozens of inline migrations in database/db.js; each test then ran only the
// phase1+phase5 chains, so code added later (price overrides, counter-par
// replenishment, case_size, sub-brands…) saw missing columns. Adding a column
// that already exists throws, so every add is guarded.
//
// Keep in sync with the ALTER TABLE blocks in database/db.js MIGRATIONS —
// this mirrors their final state, not their order.

function hasColumn(db, table, col) {
  const stmt = db.prepare(`PRAGMA table_info(${table})`);
  let found = false;
  while (stmt.step()) { if (stmt.getAsObject().name === col) { found = true; break; } }
  stmt.free();
  return found;
}

function hasTable(db, table) {
  const stmt = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?");
  stmt.bind([table]);
  const exists = stmt.step();
  stmt.free();
  return exists;
}

function addCol(db, table, col, def) {
  if (hasTable(db, table) && !hasColumn(db, table, col)) {
    db.run(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
  }
}

// Applies every column the current code paths touch that the fixture lacks.
// Idempotent — safe to call on a fully-migrated DB.
function patchFixtureSchema(db) {
  const cols = [
    // inventory_items — counter-par auto-replenish (db.js ~v47)
    ['inventory_items', 'counter_par', 'REAL DEFAULT NULL'],
    ['inventory_items', 'counter_auto', 'INTEGER NOT NULL DEFAULT 0'],
    // inventory_items — SCM/TP/excise/brand fields
    ['inventory_items', 'case_size', 'INTEGER DEFAULT NULL'],
    ['inventory_items', 'mrp', 'REAL DEFAULT NULL'],
    ['inventory_items', 'abv_percent', 'REAL DEFAULT NULL'],
    ['inventory_items', 'scm_item_code', 'TEXT DEFAULT NULL'],
    ['inventory_items', 'excise_class', 'TEXT DEFAULT NULL'],
    ['inventory_items', 'origin', 'TEXT DEFAULT NULL'],
    ['inventory_items', 'display_name', 'TEXT DEFAULT NULL'],
    ['inventory_items', 'is_parent_brand', 'INTEGER NOT NULL DEFAULT 0'],
    ['inventory_items', 'parent_item_id', 'INTEGER DEFAULT NULL'],
    ['inventory_items', 'pour_priority', 'INTEGER DEFAULT NULL'],
    ['inventory_items', 'barcode', 'TEXT DEFAULT NULL'],
    // inventory_items — pack bridge (purchase_unit/conversion_qty); read by
    // PurchaseService confirm + kitchen pack flows.
    ['inventory_items', 'purchase_unit', 'TEXT DEFAULT NULL'],
    ['inventory_items', 'consumption_unit', 'TEXT DEFAULT NULL'],
    ['inventory_items', 'conversion_qty', 'REAL DEFAULT NULL'],
    ['inventory_items', 'preferred_supplier_id', 'INTEGER DEFAULT NULL'],
    // stock_movements
    ['stock_movements', 'reason', 'TEXT DEFAULT NULL'],
    // suppliers — SCM party fields
    ['suppliers', 'scm_party_code', 'TEXT DEFAULT NULL'],
    ['suppliers', 'district', 'TEXT DEFAULT NULL'],
    // purchases — TP header + transporter block (v21 inline migration)
    ['purchases', 'manual_tp_no', 'TEXT DEFAULT NULL'],
    ['purchases', 'received_date', 'TEXT DEFAULT NULL'],
    ['purchases', 'inward_no', 'TEXT DEFAULT NULL'],
    ['purchases', 'inward_date', 'TEXT DEFAULT NULL'],
    ['purchases', 'paid_amount', 'REAL DEFAULT 0'],
    ['purchases', 'discount_amount', 'REAL DEFAULT 0'],
    ['purchases', 'tcs_percent', 'REAL DEFAULT 0'],
    ['purchases', 'extra_charges', 'REAL DEFAULT 0'],
    ['purchases', 'transporter_name', 'TEXT DEFAULT NULL'],
    ['purchases', 'transporter_address', 'TEXT DEFAULT NULL'],
    ['purchases', 'transporter_route', 'TEXT DEFAULT NULL'],
    ['purchases', 'vehicle_no', 'TEXT DEFAULT NULL'],
    ['purchases', 'driver_name', 'TEXT DEFAULT NULL'],
    ['purchases', 'driver_mobile', 'TEXT DEFAULT NULL'],
    ['purchases', 'driver_license', 'TEXT DEFAULT NULL'],
    ['purchases', 'transporter_city', 'TEXT DEFAULT NULL'],
    // purchase_items — TP line detail + per-pack factor
    ['purchase_items', 'tp_no', 'TEXT DEFAULT NULL'],
    ['purchase_items', 'qty_cases', 'REAL DEFAULT NULL'],
    ['purchase_items', 'case_size', 'REAL DEFAULT NULL'],
    ['purchase_items', 'batch_no', 'TEXT DEFAULT NULL'],
    ['purchase_items', 'mfg_month', 'TEXT DEFAULT NULL'],
    ['purchase_items', 'mrp', 'REAL DEFAULT NULL'],
    // kot_items / bar_order_items — unit price + rate-override cols
    ['kot_items', 'unit_price', 'REAL DEFAULT NULL'],
    ['kot_items', 'original_price', 'REAL DEFAULT NULL'],
    ['kot_items', 'price_overridden', 'INTEGER NOT NULL DEFAULT 0'],
    ['bar_order_items', 'original_price', 'REAL DEFAULT NULL'],
    ['bar_order_items', 'price_overridden', 'INTEGER NOT NULL DEFAULT 0'],
    // menu_items
    ['menu_items', 'barcode', 'TEXT DEFAULT NULL'],
    // merge-tables (v40/v41) — KOT/BOT print path + live/bill labels
    ['tables', 'merged_into', 'INTEGER NULL'],
    ['bills', 'table_label', 'TEXT NULL'],
    // order_items / bill_items — rate-override + consumption linkage (v43/v55)
    ['order_items', 'original_price', 'REAL DEFAULT NULL'],
    ['order_items', 'price_overridden', 'INTEGER NOT NULL DEFAULT 0'],
    ['bill_items', 'original_price', 'REAL DEFAULT NULL'],
    ['bill_items', 'price_overridden', 'INTEGER NOT NULL DEFAULT 0'],
    ['bill_items', 'consumption_movement_id', 'INTEGER DEFAULT NULL'],
    // payments — multi-UPI account marker
    ['payments', 'reference', 'TEXT DEFAULT NULL'],
    // ledger flags + order revision counter (guarded reads, cheap to add)
    ['orders', 'ledger', 'INTEGER NOT NULL DEFAULT 0'],
    ['bills', 'ledger', 'INTEGER NOT NULL DEFAULT 0'],
    ['orders', 'revision', 'INTEGER NOT NULL DEFAULT 0'],
    // orders / bills — customer fields used by newer handlers
    ['orders', 'order_type', "TEXT NOT NULL DEFAULT 'dine_in'"],
    ['orders', 'customer_id', 'INTEGER DEFAULT NULL'],
    ['orders', 'customer_name', 'TEXT DEFAULT NULL'],
    ['orders', 'customer_phone', 'TEXT DEFAULT NULL'],
    ['orders', 'delivery_address', 'TEXT DEFAULT NULL'],
    ['bills', 'customer_id', 'INTEGER DEFAULT NULL'],
    ['bills', 'customer_name', 'TEXT DEFAULT NULL'],
    ['bills', 'customer_phone', 'TEXT DEFAULT NULL'],
    ['bills', 'customer_address', 'TEXT DEFAULT NULL'],
    // counter display order (v101) — DailyRegisterService ORDER BY reads it
    ['inventory_items', 'counter_sort', 'INTEGER DEFAULT NULL'],
    // menu short code (v29) — billing getBill SELECTs mi.short_code
    ['menu_items', 'short_code', 'TEXT DEFAULT NULL'],
    // returns linkage (v103)
    ['bill_items', 'returned_quantity', 'REAL DEFAULT 0'],
  ];
  for (const [t, c, def] of cols) addCol(db, t, c, def);
  // Customers + groups — production v22/v25/v27 schema (permit fields,
  // soft-deactivation, group link). customers.js SELECTs permit_holder etc.
  if (!hasTable(db, 'customers')) {
    db.run(`CREATE TABLE customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT DEFAULT '',
      address TEXT DEFAULT '',
      permit_holder INTEGER NOT NULL DEFAULT 0,
      permit_number TEXT DEFAULT NULL,
      notes TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      group_id INTEGER DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      updated_at TEXT DEFAULT NULL
    )`);
  } else {
    addCol(db, 'customers', 'permit_holder', 'INTEGER NOT NULL DEFAULT 0');
    addCol(db, 'customers', 'permit_number', 'TEXT DEFAULT NULL');
    addCol(db, 'customers', 'notes', "TEXT DEFAULT ''");
    addCol(db, 'customers', 'is_active', 'INTEGER NOT NULL DEFAULT 1');
    addCol(db, 'customers', 'group_id', 'INTEGER DEFAULT NULL');
    addCol(db, 'customers', 'updated_at', 'TEXT DEFAULT NULL');
  }
  if (!hasTable(db, 'customer_groups')) {
    db.run(`CREATE TABLE customer_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    )`);
  }
  // sales_returns (v103) — billing.js/orders.js query it unguarded for
  // returned totals on bills. Mirrors the v103 CREATE TABLE verbatim.
  if (!hasTable(db, 'sales_returns')) {
    db.run(`CREATE TABLE sales_returns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      return_number TEXT UNIQUE,
      bill_id INTEGER NOT NULL,
      order_id INTEGER,
      subtotal REAL NOT NULL DEFAULT 0,
      tax_reversal REAL NOT NULL DEFAULT 0,
      grand_total REAL NOT NULL DEFAULT 0,
      refund_method TEXT,
      reason TEXT,
      returned_by INTEGER,
      idempotency_key TEXT,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      period_id INTEGER
    )`);
    db.run('CREATE INDEX IF NOT EXISTS idx_sr_bill ON sales_returns(bill_id)');
    db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_sr_idem ON sales_returns(idempotency_key) WHERE idempotency_key IS NOT NULL');
  }
  if (!hasTable(db, 'sales_return_items')) {
    db.run(`CREATE TABLE sales_return_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      return_id INTEGER NOT NULL REFERENCES sales_returns(id),
      bill_item_id INTEGER NOT NULL,
      menu_item_id INTEGER,
      inventory_item_id INTEGER,
      item_name TEXT,
      quantity REAL NOT NULL,
      unit_price REAL NOT NULL,
      line_total REAL NOT NULL
    )`);
    db.run('CREATE INDEX IF NOT EXISTS idx_sri_return ON sales_return_items(return_id)');
    db.run('CREATE INDEX IF NOT EXISTS idx_sri_billitem ON sales_return_items(bill_item_id)');
  }
}

module.exports = { patchFixtureSchema, addCol, hasColumn, hasTable };
