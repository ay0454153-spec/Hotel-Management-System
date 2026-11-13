// database/schema.js
// Pure SQL schema definitions for better-sqlite3

const SCHEMA = `
PRAGMA journal_mode=DELETE;
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS schema_version (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  description TEXT
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  pin TEXT,
  role TEXT NOT NULL DEFAULT 'cashier' CHECK(role IN ('owner','manager','cashier','kitchen','bar','waiter')),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  icon TEXT DEFAULT '🍽️',
  sort_order INTEGER DEFAULT 0,
  item_type TEXT NOT NULL DEFAULT 'kitchen',
  print_kot INTEGER NOT NULL DEFAULT 1,
  print_bar INTEGER NOT NULL DEFAULT 0,
  tax_profile_id INTEGER DEFAULT NULL REFERENCES tax_profiles(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS menu_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  price REAL NOT NULL DEFAULT 0,
  is_available INTEGER NOT NULL DEFAULT 1,
  inventory_item_id INTEGER REFERENCES inventory_items(id) ON DELETE SET NULL,
  peg_size_ml INTEGER DEFAULT NULL,
  recipe_exempt INTEGER NOT NULL DEFAULT 0,
  barcode TEXT DEFAULT NULL,
  external_id TEXT DEFAULT NULL,
  import_source TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS tables (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  table_number TEXT NOT NULL UNIQUE,
  capacity INTEGER NOT NULL DEFAULT 4,
  status TEXT NOT NULL DEFAULT 'available' CHECK(status IN ('available','occupied','billing','reserved','inactive')),
  floor_name TEXT DEFAULT 'Ground Floor',
  ledger INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS customer_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT DEFAULT '',
  address TEXT DEFAULT '',
  permit_holder INTEGER NOT NULL DEFAULT 0,
  permit_number TEXT DEFAULT NULL,
  notes TEXT DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  group_id INTEGER DEFAULT NULL REFERENCES customer_groups(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS idx_customers_group ON customers(group_id);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  table_id INTEGER REFERENCES tables(id) ON DELETE SET NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','held','billed','paid','cancelled')),
  order_type TEXT NOT NULL DEFAULT 'dine_in' CHECK(order_type IN ('dine_in','takeaway','delivery')),
  ledger INTEGER NOT NULL DEFAULT 0,
  customer_id INTEGER DEFAULT NULL REFERENCES customers(id) ON DELETE SET NULL,
  customer_name TEXT DEFAULT NULL,
  customer_phone TEXT DEFAULT NULL,
  delivery_address TEXT DEFAULT NULL,
  notes TEXT DEFAULT '',
  revision INTEGER NOT NULL DEFAULT 0,
  bill_requested_at TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  menu_item_id INTEGER REFERENCES menu_items(id) ON DELETE SET NULL,
  item_name TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  unit_price REAL NOT NULL,
  notes TEXT DEFAULT '',
  original_price REAL DEFAULT NULL,
  price_overridden INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS bills (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  bill_number TEXT NOT NULL UNIQUE,
  subtotal REAL NOT NULL DEFAULT 0,
  food_subtotal REAL NOT NULL DEFAULT 0,
  liquor_subtotal REAL NOT NULL DEFAULT 0,
  gst_percent REAL NOT NULL DEFAULT 5,
  gst_amount REAL NOT NULL DEFAULT 0,
  food_gst_percent REAL NOT NULL DEFAULT 5,
  food_gst_amount REAL NOT NULL DEFAULT 0,
  liquor_excise_percent REAL NOT NULL DEFAULT 0,
  liquor_excise_amount REAL NOT NULL DEFAULT 0,
  discount_type TEXT DEFAULT 'none' CHECK(discount_type IN ('percent','fixed','none')),
  discount_value REAL DEFAULT 0,
  discount_amount REAL DEFAULT 0,
  grand_total REAL NOT NULL DEFAULT 0,
  payment_method TEXT DEFAULT 'cash',
  paid_at TEXT DEFAULT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  khata_customer_name TEXT DEFAULT NULL,
  khata_status TEXT DEFAULT NULL,
  customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  customer_name TEXT DEFAULT NULL,
  customer_phone TEXT DEFAULT NULL,
  customer_address TEXT DEFAULT NULL,
  collected_at TEXT DEFAULT NULL,
  collected_by INTEGER REFERENCES users(id) ON DELETE SET NULL DEFAULT NULL,
  collection_method TEXT DEFAULT NULL,
  is_voided INTEGER NOT NULL DEFAULT 0,
  voided_by INTEGER DEFAULT NULL,
  voided_at TEXT DEFAULT NULL,
  void_reason TEXT DEFAULT NULL,
  ledger INTEGER NOT NULL DEFAULT 0,
  tax_profile_id INTEGER DEFAULT NULL REFERENCES tax_profiles(id) ON DELETE SET NULL,
  tax_breakdown TEXT DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS kot_tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER REFERENCES orders(id) ON DELETE CASCADE,
  table_id INTEGER REFERENCES tables(id) ON DELETE SET NULL,
  ticket_number TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','preparing','ready','delivered')),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS kot_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kot_id INTEGER NOT NULL REFERENCES kot_tickets(id) ON DELETE CASCADE,
  menu_item_id INTEGER REFERENCES menu_items(id) ON DELETE SET NULL,
  item_name TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','done')),
  unit_price REAL DEFAULT NULL,
  notes TEXT NOT NULL DEFAULT '',
  original_price REAL DEFAULT NULL,
  price_overridden INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS bar_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER REFERENCES orders(id) ON DELETE CASCADE,
  table_id INTEGER REFERENCES tables(id) ON DELETE SET NULL,
  bartender_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','preparing','ready','served')),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS bar_order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bar_order_id INTEGER NOT NULL REFERENCES bar_orders(id) ON DELETE CASCADE,
  menu_item_id INTEGER REFERENCES menu_items(id) ON DELETE SET NULL,
  item_name TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  peg_size TEXT DEFAULT '',
  unit_price REAL NOT NULL DEFAULT 0,
  original_price REAL DEFAULT NULL,
  price_overridden INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS inventory_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  category TEXT DEFAULT 'General',
  current_stock REAL NOT NULL DEFAULT 0,
  store_stock REAL NOT NULL DEFAULT 0,
  counter_stock REAL NOT NULL DEFAULT 0,
  unit TEXT DEFAULT 'units',
  min_stock_level REAL NOT NULL DEFAULT 0,
  cost_per_unit REAL DEFAULT 0,
  is_liquor INTEGER NOT NULL DEFAULT 0,
  bottle_size_ml INTEGER DEFAULT 750,
  commission_type TEXT DEFAULT 'fixed',
  commission_value REAL DEFAULT 0,
  barcode TEXT DEFAULT NULL,
  excise_class TEXT DEFAULT NULL,
  origin TEXT DEFAULT NULL,
  case_size INTEGER DEFAULT NULL,
  mrp REAL DEFAULT NULL,
  abv_percent REAL DEFAULT NULL,
  scm_item_code TEXT DEFAULT NULL,
  display_name TEXT DEFAULT NULL,
  purchase_unit TEXT DEFAULT NULL,
  consumption_unit TEXT DEFAULT NULL,
  conversion_qty REAL DEFAULT NULL,
  -- Liquor sub-brand consolidation: is_parent_brand=1 marks a display-only
  -- brand shell (never holds stock/SCM, never purchased/consumed);
  -- parent_item_id links a sub-brand SKU to its shell; pour_priority orders
  -- which sub-brand the billing resolver drains first.
  is_parent_brand INTEGER NOT NULL DEFAULT 0,
  parent_item_id INTEGER DEFAULT NULL,
  pour_priority INTEGER DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- SCM portal's verbatim label for each local item code — the portal's
-- Multiple Sales Entry upload needs its own brand/size strings, which our
-- name/bottle_size_ml can't reconstruct (e.g. "180 ML (Pet)").
CREATE TABLE IF NOT EXISTS scm_code_map (
  code TEXT PRIMARY KEY,
  brand TEXT DEFAULT '',
  size_label TEXT DEFAULT '',
  size_ml INTEGER DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inventory_item_id INTEGER REFERENCES inventory_items(id) ON DELETE CASCADE,
  movement_type TEXT NOT NULL CHECK(movement_type IN ('in','out','adjustment','issue_to_counter','return_to_store')),
  quantity REAL NOT NULL,
  reference_type TEXT DEFAULT '',
  reference_id INTEGER DEFAULT NULL,
  purchase_item_id INTEGER DEFAULT NULL,
  reason TEXT DEFAULT NULL,
  is_reversal INTEGER NOT NULL DEFAULT 0,
  related_movement_id INTEGER DEFAULT NULL,
  reversal_group_id TEXT DEFAULT NULL,
  notes TEXT DEFAULT '',
  tp_number TEXT DEFAULT '',
  tp_date TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS transfer_receivers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  address TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS stock_transfers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  transfer_no TEXT UNIQUE NOT NULL,
  receiver_id INTEGER NOT NULL REFERENCES transfer_receivers(id),
  transfer_date TEXT NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'cash',
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK(status IN ('confirmed','cancelled')),
  total_qty REAL NOT NULL DEFAULT 0,
  total_amount REAL NOT NULL DEFAULT 0,
  notes TEXT DEFAULT '',
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  cancelled_at TEXT
);

CREATE TABLE IF NOT EXISTS stock_transfer_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  transfer_id INTEGER NOT NULL REFERENCES stock_transfers(id) ON DELETE CASCADE,
  inventory_item_id INTEGER NOT NULL REFERENCES inventory_items(id),
  qty REAL NOT NULL,
  rate REAL NOT NULL DEFAULT 0,
  amount REAL NOT NULL DEFAULT 0,
  scm_item_code TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT DEFAULT '',
  email TEXT DEFAULT '',
  address TEXT DEFAULT '',
  gstin TEXT DEFAULT '',
  scm_party_code TEXT DEFAULT NULL,
  district TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS purchases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
  invoice_number TEXT DEFAULT '',
  tp_number TEXT DEFAULT '',
  tp_date TEXT DEFAULT '',
  invoice_date TEXT DEFAULT (date('now','localtime')),
  due_date TEXT DEFAULT '',
  subtotal REAL DEFAULT 0,
  tax_amount REAL DEFAULT 0,
  total_amount REAL DEFAULT 0,
  status TEXT DEFAULT 'draft' CHECK(status IN ('draft','confirmed','paid','cancelled')),
  notes TEXT DEFAULT '',
  manual_tp_no TEXT DEFAULT NULL,
  received_date TEXT DEFAULT NULL,
  inward_no TEXT DEFAULT NULL,
  inward_date TEXT DEFAULT NULL,
  paid_amount REAL DEFAULT 0,
  discount_amount REAL DEFAULT 0,
  tcs_percent REAL DEFAULT 0,
  extra_charges REAL DEFAULT 0,
  transporter_name TEXT DEFAULT NULL,
  transporter_address TEXT DEFAULT NULL,
  transporter_route TEXT DEFAULT NULL,
  vehicle_no TEXT DEFAULT NULL,
  driver_name TEXT DEFAULT NULL,
  driver_mobile TEXT DEFAULT NULL,
  driver_license TEXT DEFAULT NULL,
  transporter_city TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS purchase_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  inventory_item_id INTEGER REFERENCES inventory_items(id) ON DELETE SET NULL,
  item_name TEXT NOT NULL,
  quantity REAL NOT NULL DEFAULT 1,
  ordered_qty REAL DEFAULT NULL,
  unit TEXT DEFAULT 'units',
  rate REAL NOT NULL DEFAULT 0,
  tax_percent REAL DEFAULT 0,
  total_amount REAL DEFAULT 0,
  tp_no TEXT DEFAULT NULL,
  qty_cases REAL DEFAULT NULL,
  case_size REAL DEFAULT NULL,
  batch_no TEXT DEFAULT NULL,
  mfg_month TEXT DEFAULT NULL,
  mrp REAL DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  opened_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  closed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  shift_name TEXT DEFAULT 'Day Shift',
  opening_time TEXT DEFAULT (datetime('now','localtime')),
  closing_time TEXT DEFAULT NULL,
  opening_cash REAL DEFAULT 0,
  closing_cash REAL DEFAULT 0,
  expected_closing_cash REAL DEFAULT 0,
  cash_variance REAL DEFAULT 0,
  cash_withdrawn REAL DEFAULT 0,
  cash_carried REAL DEFAULT 0,
  shift_notes TEXT DEFAULT '',
  notes TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS tax_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  total_percent REAL NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS tax_profile_components (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL REFERENCES tax_profiles(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  percent REAL NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS recipes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  menu_item_id INTEGER NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  name TEXT DEFAULT '',
  yield_servings REAL NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  source TEXT DEFAULT '',
  source_item_id TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS recipe_ingredients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  inventory_item_id INTEGER REFERENCES inventory_items(id) ON DELETE SET NULL,
  quantity REAL NOT NULL DEFAULT 0,
  unit TEXT DEFAULT '',
  source_name TEXT DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS expense_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_number TEXT NOT NULL,
  expense_date TEXT NOT NULL DEFAULT (date('now','localtime')),
  category_id INTEGER REFERENCES expense_categories(id) ON DELETE SET NULL,
  payee TEXT DEFAULT '',
  supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
  amount REAL NOT NULL DEFAULT 0 CHECK(amount >= 0),
  payment_method TEXT NOT NULL DEFAULT 'cash'
    CHECK(payment_method IN ('cash','upi','card','bank','credit')),
  status TEXT NOT NULL DEFAULT 'recorded'
    CHECK(status IN ('recorded','pending','paid','void')),
  bill_ref TEXT DEFAULT '',
  attachment_path TEXT DEFAULT '',
  shift_id INTEGER REFERENCES shifts(id) ON DELETE SET NULL,
  voided_at TEXT, voided_by INTEGER, void_reason TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT
);

-- LAN device registry: every phone/PC that completes a LAN login lands a row
-- here (keyed by the client's stable X-Device-Id). Owner/manager can revoke a
-- lost or personal device — revoked keys get 403 on the next request.
CREATE TABLE IF NOT EXISTS lan_devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL UNIQUE,
  label TEXT DEFAULT '',
  first_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  first_seen TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  last_seen TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  last_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  last_ip TEXT DEFAULT '',
  revoked INTEGER NOT NULL DEFAULT 0,
  revoked_at TEXT DEFAULT NULL,
  revoked_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_orders_table ON orders(table_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_bills_paid_at ON bills(paid_at);
CREATE INDEX IF NOT EXISTS idx_kot_status ON kot_tickets(status);
CREATE INDEX IF NOT EXISTS idx_bar_status ON bar_orders(status);
CREATE INDEX IF NOT EXISTS idx_inv_stock ON inventory_items(current_stock, min_stock_level);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);
CREATE INDEX IF NOT EXISTS idx_tax_components_profile ON tax_profile_components(profile_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_recipes_menu_item ON recipes(menu_item_id);
CREATE INDEX IF NOT EXISTS idx_recipe_ing_recipe ON recipe_ingredients(recipe_id);
CREATE INDEX IF NOT EXISTS idx_recipe_ing_item ON recipe_ingredients(inventory_item_id);
`;

module.exports = { SCHEMA };
