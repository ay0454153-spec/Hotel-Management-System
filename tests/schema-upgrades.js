// tests/schema-upgrades.js
// Brings the v1-production-style fixture DB up to the columns the
// current services expect (schema drift: the fixture only gets
// MIGRATIONS[0] + PHASE5 migrations). Every ALTER/CREATE is guarded
// so applying it on a DB that already has the object is a no-op.
// Keep this list in step with database/schema.js when new columns
// land in services.

function hasTable(db, name) {
  try {
    const r = db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name=?", [name]);
    return r.length > 0 && r[0].values.length > 0;
  } catch (_) { return false; }
}

function hasColumn(db, table, column) {
  try {
    const r = db.exec(`PRAGMA table_info(${table})`);
    return r.length > 0 && r[0].values.some((v) => v[1] === column);
  } catch (_) { return false; }
}

function addColumn(db, table, column, def) {
  if (!hasTable(db, table)) return;
  if (!hasColumn(db, table, column)) {
    db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
  }
}

function applyLateSchema(db) {
  // ---- inventory_items (post-v19 additions used by stock/excise code)
  const invCols = [
    ['barcode', 'TEXT DEFAULT NULL'],
    ['excise_class', 'TEXT DEFAULT NULL'],
    ['origin', 'TEXT DEFAULT NULL'],
    ['case_size', 'INTEGER DEFAULT NULL'],
    ['mrp', 'REAL DEFAULT NULL'],
    ['abv_percent', 'REAL DEFAULT NULL'],
    ['scm_item_code', 'TEXT DEFAULT NULL'],
    ['display_name', 'TEXT DEFAULT NULL'],
    ['purchase_unit', 'TEXT DEFAULT NULL'],
    ['consumption_unit', 'TEXT DEFAULT NULL'],
    ['conversion_qty', 'REAL DEFAULT NULL'],
    ['is_parent_brand', 'INTEGER NOT NULL DEFAULT 0'],
    ['parent_item_id', 'INTEGER DEFAULT NULL'],
    ['pour_priority', 'INTEGER DEFAULT NULL'],
    ['preferred_supplier_id', 'INTEGER DEFAULT NULL'],
    ['counter_par', 'REAL DEFAULT NULL'],
    ['counter_auto', 'INTEGER NOT NULL DEFAULT 0'],
    ['store_par', 'REAL DEFAULT NULL'],
  ];
  for (const [c, d] of invCols) addColumn(db, 'inventory_items', c, d);

  // ---- purchase_items (TP line detail + per-pack factor)
  const piCols = [
    ['tp_no', 'TEXT DEFAULT NULL'],
    ['qty_cases', 'REAL DEFAULT NULL'],
    ['case_size', 'REAL DEFAULT NULL'],
    ['batch_no', 'TEXT DEFAULT NULL'],
    ['mfg_month', 'TEXT DEFAULT NULL'],
    ['mrp', 'REAL DEFAULT NULL'],
  ];
  for (const [c, d] of piCols) addColumn(db, 'purchase_items', c, d);

  // ---- purchases (TP + payment fields used by services)
  const pCols = [
    ['tp_date', 'TEXT DEFAULT NULL'],
    ['invoice_number', 'TEXT DEFAULT NULL'],
    ['transport_mode', 'TEXT DEFAULT NULL'],
    ['vehicle_number', 'TEXT DEFAULT NULL'],
    ['driver_name', 'TEXT DEFAULT NULL'],
    ['driver_mobile', 'TEXT DEFAULT NULL'],
    ['driver_license', 'TEXT DEFAULT NULL'],
    ['transporter_city', 'TEXT DEFAULT NULL'],
    ['payment_status', "TEXT DEFAULT 'unpaid'"],
    ['paid_amount', 'REAL DEFAULT 0'],
    ['excise_exempt', 'INTEGER NOT NULL DEFAULT 0'],
  ];
  for (const [c, d] of pCols) addColumn(db, 'purchases', c, d);

  // ---- bills (customer snapshot + void + label + ledger + tax profile)
  const bCols = [
    ['customer_id', 'INTEGER DEFAULT NULL'],
    ['customer_name', 'TEXT DEFAULT NULL'],
    ['customer_phone', 'TEXT DEFAULT NULL'],
    ['customer_address', 'TEXT DEFAULT NULL'],
    ['table_label', 'TEXT DEFAULT NULL'],
    ['collected_at', 'TEXT DEFAULT NULL'],
    ['collected_by', 'INTEGER DEFAULT NULL'],
    ['collection_method', 'TEXT DEFAULT NULL'],
    ['is_voided', 'INTEGER NOT NULL DEFAULT 0'],
    ['voided_by', 'INTEGER DEFAULT NULL'],
    ['voided_at', 'TEXT DEFAULT NULL'],
    ['void_reason', 'TEXT DEFAULT NULL'],
    ['ledger', 'INTEGER NOT NULL DEFAULT 0'],
    ['tax_profile_id', 'INTEGER DEFAULT NULL'],
    ['tax_breakdown', 'TEXT DEFAULT NULL'],
  ];
  for (const [c, d] of bCols) addColumn(db, 'bills', c, d);

  // ---- orders (order type + customer + ledger)
  const oCols = [
    ['order_type', "TEXT NOT NULL DEFAULT 'dine_in'"],
    ['ledger', 'INTEGER NOT NULL DEFAULT 0'],
    ['customer_id', 'INTEGER DEFAULT NULL'],
    ['customer_name', 'TEXT DEFAULT NULL'],
    ['customer_phone', 'TEXT DEFAULT NULL'],
    ['delivery_address', 'TEXT DEFAULT NULL'],
  ];
  for (const [c, d] of oCols) addColumn(db, 'orders', c, d);

  // ---- order_items (price-override tracking)
  const oiCols = [
    ['original_price', 'REAL DEFAULT NULL'],
    ['price_overridden', 'INTEGER NOT NULL DEFAULT 0'],
  ];
  for (const [c, d] of oiCols) addColumn(db, 'order_items', c, d);

  // ---- stock_movements (excise reason + link columns)
  const smCols = [
    ['reason', 'TEXT DEFAULT NULL'],
    ['is_reversal', 'INTEGER NOT NULL DEFAULT 0'],
    ['related_movement_id', 'INTEGER DEFAULT NULL'],
    ['reversal_group_id', 'TEXT DEFAULT NULL'],
    ['order_item_id', 'INTEGER DEFAULT NULL'],
    ['bill_item_id', 'INTEGER DEFAULT NULL'],
    ['purchase_item_id', 'INTEGER DEFAULT NULL'],
  ];
  for (const [c, d] of smCols) addColumn(db, 'stock_movements', c, d);

  // ---- bill_items (peg sale metadata + void + consumption tracking)
  const biCols = [
    ['order_item_id', 'INTEGER DEFAULT NULL'],
    ['menu_item_id', 'INTEGER DEFAULT NULL'],
    ['inventory_item_id', 'INTEGER DEFAULT NULL'],
    ['peg_size_ml', 'REAL DEFAULT NULL'],
    ['bottle_size_ml', 'INTEGER DEFAULT NULL'],
    ['consumed_quantity', 'REAL DEFAULT NULL'],
    ['consumed_at', 'TEXT DEFAULT NULL'],
    ['consumption_movement_id', 'INTEGER DEFAULT NULL'],
    ['is_voided', 'INTEGER NOT NULL DEFAULT 0'],
    ['void_reason', 'TEXT DEFAULT NULL'],
    ['voided_by', 'INTEGER DEFAULT NULL'],
    ['voided_at', 'TEXT DEFAULT NULL'],
  ];
  for (const [c, d] of biCols) addColumn(db, 'bill_items', c, d);

  // ---- kot_items / bar_order_items (ticket line pricing — kot.js inserts
  //      these columns unconditionally; bar.js uses them when present)
  const kiCols = [
    ['unit_price', 'REAL DEFAULT NULL'],
    ['original_price', 'REAL DEFAULT NULL'],
    ['price_overridden', 'INTEGER NOT NULL DEFAULT 0'],
    ['notes', 'TEXT DEFAULT NULL'],
  ];
  for (const [c, d] of kiCols) addColumn(db, 'kot_items', c, d);
  const boiCols = [
    ['original_price', 'REAL DEFAULT NULL'],
    ['price_overridden', 'INTEGER NOT NULL DEFAULT 0'],
    ['notes', 'TEXT DEFAULT NULL'],
  ];
  for (const [c, d] of boiCols) addColumn(db, 'bar_order_items', c, d);

  // ---- menu_item_prices (tier pricing table — rateFlags reads it when present)
  if (!hasTable(db, 'menu_item_prices')) {
    db.run(`CREATE TABLE menu_item_prices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      menu_item_id INTEGER NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
      price_type TEXT NOT NULL DEFAULT 'mrp',
      price REAL NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    )`);
  }

  // ---- suppliers (SCM party code + contact detail)
  const sCols = [
    ['scm_party_code', 'TEXT DEFAULT NULL'],
    ['contact_person', 'TEXT DEFAULT NULL'],
    ['phone', 'TEXT DEFAULT NULL'],
    ['email', 'TEXT DEFAULT NULL'],
    ['address', 'TEXT DEFAULT NULL'],
    ['gstin', 'TEXT DEFAULT NULL'],
  ];
  for (const [c, d] of sCols) addColumn(db, 'suppliers', c, d);

  // ---- missing tables
  if (!hasTable(db, 'customer_groups')) {
    db.run(`CREATE TABLE customer_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      notes TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    )`);
  }
  addColumn(db, 'customer_groups', 'is_active', 'INTEGER NOT NULL DEFAULT 1');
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
      group_id INTEGER REFERENCES customer_groups(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    )`);
  }
  const cCols = [
    ['permit_holder', 'INTEGER NOT NULL DEFAULT 0'],
    ['permit_number', 'TEXT DEFAULT NULL'],
    ['notes', "TEXT DEFAULT ''"],
    ['is_active', 'INTEGER NOT NULL DEFAULT 1'],
    ['group_id', 'INTEGER DEFAULT NULL'],
  ];
  for (const [c, d] of cCols) addColumn(db, 'customers', c, d);
  if (!hasTable(db, 'scm_code_map')) {
    db.run(`CREATE TABLE scm_code_map (
      code TEXT PRIMARY KEY,
      brand TEXT DEFAULT '',
      size_label TEXT DEFAULT '',
      size_ml INTEGER DEFAULT NULL,
      updated_at TEXT DEFAULT NULL
    )`);
  }
  if (!hasTable(db, 'tax_profiles')) {
    db.run(`CREATE TABLE tax_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      food_gst_percent REAL DEFAULT 5,
      liquor_excise_percent REAL DEFAULT 0,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    )`);
  }
}

module.exports = { applyLateSchema, hasColumn, hasTable };
