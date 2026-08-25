# 08 — Database Schema Reference

**Confidence:** High (verified against `database/schema.js:4-242` and `database/db.js`)

> Source: `database/schema.js`, `database/db.js:44-54, 86-586, 699-1091`

---

## Database engine

- **Engine:** SQLite via `sql.js` (WebAssembly)
- **Location:** `%APPDATA%\samindra\samindra.db` (Windows: `C:\Users\[user]\AppData\Roaming\samindra\samindra.db`)
- **PRAGMA:** `journal_mode=DELETE`, `foreign_keys=ON`
- **WASM path (prod):** `process.resourcesPath/app.asar.unpacked/node_modules/sql.js/dist`
- **Atomic saves:** Export DB to .tmp → validate → rename
- **Size:** Typically 5-50MB

> Source: `database/db.js:5, 44-54, 717-732`, `database/schema.js:5-6`

---

## Tables (19)

### 1. schema_version
```sql
CREATE TABLE IF NOT EXISTS schema_version (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  description TEXT
);
```
Tracks applied migrations. Currently at version 16.

### 2. users
```sql
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,          -- bcrypt (10 rounds)
  pin TEXT,                              -- 4-digit, PLAIN TEXT
  role TEXT NOT NULL DEFAULT 'cashier'
    CHECK(role IN ('owner','manager','cashier','kitchen','bar')),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
```

### 3. categories
```sql
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  icon TEXT DEFAULT '🍽️',
  sort_order INTEGER DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
```

### 4. menu_items
```sql
CREATE TABLE IF NOT EXISTS menu_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  price REAL NOT NULL DEFAULT 0,
  is_available INTEGER NOT NULL DEFAULT 1,
  inventory_item_id INTEGER REFERENCES inventory_items(id) ON DELETE SET NULL,
  peg_size_ml INTEGER DEFAULT NULL,      -- for liquor pegs
  barcode TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
```
**Note:** `category` and `is_liquor` columns added via migration 13.

### 5. tables
```sql
CREATE TABLE IF NOT EXISTS tables (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  table_number TEXT NOT NULL UNIQUE,
  capacity INTEGER NOT NULL DEFAULT 4,
  status TEXT NOT NULL DEFAULT 'available'
    CHECK(status IN ('available','occupied','billing','reserved')),
  floor_name TEXT DEFAULT 'Ground Floor',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
```

### 6. orders
```sql
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  table_id INTEGER REFERENCES tables(id) ON DELETE SET NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,  -- staff/cashier, NOT customer
  status TEXT NOT NULL DEFAULT 'open'
    CHECK(status IN ('open','held','billed','paid','cancelled')),
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
```

### 7. order_items
```sql
CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  menu_item_id INTEGER REFERENCES menu_items(id) ON DELETE SET NULL,
  item_name TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  unit_price REAL NOT NULL,
  notes TEXT DEFAULT ''
);
```

### 8. bills
```sql
CREATE TABLE IF NOT EXISTS bills (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  bill_number TEXT NOT NULL UNIQUE,       -- e.g., BILL-0001
  subtotal REAL NOT NULL DEFAULT 0,
  food_subtotal REAL NOT NULL DEFAULT 0,
  liquor_subtotal REAL NOT NULL DEFAULT 0,
  gst_percent REAL NOT NULL DEFAULT 5,
  gst_amount REAL NOT NULL DEFAULT 0,
  food_gst_percent REAL NOT NULL DEFAULT 5,
  food_gst_amount REAL NOT NULL DEFAULT 0,
  liquor_excise_percent REAL NOT NULL DEFAULT 0,
  liquor_excise_amount REAL NOT NULL DEFAULT 0,
  discount_type TEXT DEFAULT 'none'
    CHECK(discount_type IN ('percent','fixed','none')),
  discount_value REAL DEFAULT 0,
  discount_amount REAL DEFAULT 0,
  grand_total REAL NOT NULL DEFAULT 0,
  payment_method TEXT DEFAULT 'cash',     -- cash, upi, card (khata stored as cash)
  paid_at TEXT DEFAULT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  -- Khata fields (migration 8):
  khata_customer_name TEXT DEFAULT NULL,
  khata_status TEXT DEFAULT NULL,         -- 'pending', 'collected', NULL
  collected_at TEXT DEFAULT NULL,
  collected_by INTEGER REFERENCES users(id) ON DELETE SET NULL DEFAULT NULL,
  collection_method TEXT DEFAULT NULL     -- 'cash', 'upi', 'card'
);
```

### 9. kot_tickets
```sql
CREATE TABLE IF NOT EXISTS kot_tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER REFERENCES orders(id) ON DELETE CASCADE,
  table_id INTEGER REFERENCES tables(id) ON DELETE SET NULL,
  ticket_number TEXT NOT NULL UNIQUE,     -- e.g., KOT-0001
  status TEXT NOT NULL DEFAULT 'new'
    CHECK(status IN ('new','preparing','ready','delivered')),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
```
**Note:** Not integrated into main billing flow.

### 10. kot_items
```sql
CREATE TABLE IF NOT EXISTS kot_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kot_id INTEGER NOT NULL REFERENCES kot_tickets(id) ON DELETE CASCADE,
  menu_item_id INTEGER REFERENCES menu_items(id) ON DELETE SET NULL,
  item_name TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending','done'))
);
```

### 11. bar_orders
```sql
CREATE TABLE IF NOT EXISTS bar_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER REFERENCES orders(id) ON DELETE CASCADE,
  table_id INTEGER REFERENCES tables(id) ON DELETE SET NULL,
  bartender_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'new'
    CHECK(status IN ('new','preparing','ready','served')),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
```
**Note:** Not integrated into main billing flow.

### 12. bar_order_items
```sql
CREATE TABLE IF NOT EXISTS bar_order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bar_order_id INTEGER NOT NULL REFERENCES bar_orders(id) ON DELETE CASCADE,
  menu_item_id INTEGER REFERENCES menu_items(id) ON DELETE SET NULL,
  item_name TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  peg_size TEXT DEFAULT '',               -- stored as string
  unit_price REAL NOT NULL DEFAULT 0
);
```

### 13. inventory_items
```sql
CREATE TABLE IF NOT EXISTS inventory_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  category TEXT DEFAULT 'General',        -- free-text, not FK
  current_stock REAL NOT NULL DEFAULT 0,  -- = store_stock + counter_stock
  store_stock REAL NOT NULL DEFAULT 0,    -- migration 9
  counter_stock REAL NOT NULL DEFAULT 0,  -- migration 10
  unit TEXT DEFAULT 'units',
  min_stock_level REAL NOT NULL DEFAULT 0,
  cost_per_unit REAL DEFAULT 0,
  is_liquor INTEGER NOT NULL DEFAULT 0,
  bottle_size_ml INTEGER DEFAULT 750,
  commission_type TEXT DEFAULT 'fixed',   -- 'fixed' or 'percent' (migration 5)
  commission_value REAL DEFAULT 0,
  barcode TEXT DEFAULT NULL,              -- migration 7
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
```

### 14. stock_movements
```sql
CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inventory_item_id INTEGER REFERENCES inventory_items(id) ON DELETE CASCADE,
  movement_type TEXT NOT NULL
    CHECK(movement_type IN ('in','out','adjustment','issue_to_counter','return_to_store')),
  quantity REAL NOT NULL,
  reference_type TEXT DEFAULT '',          -- 'bill', 'purchase', 'bar_order', 'manual'
  reference_id INTEGER DEFAULT NULL,
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);
```

### 15. suppliers
```sql
CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT DEFAULT '',
  email TEXT DEFAULT '',
  address TEXT DEFAULT '',
  gstin TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
```
**Note:** No update/delete handlers exposed.

### 16. purchases
```sql
CREATE TABLE IF NOT EXISTS purchases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
  invoice_number TEXT DEFAULT '',
  tp_number TEXT DEFAULT '',               -- Transport Permit (migration 11)
  tp_date TEXT DEFAULT '',                 -- migration 11
  invoice_date TEXT DEFAULT (date('now','localtime')),
  due_date TEXT DEFAULT '',
  subtotal REAL DEFAULT 0,
  tax_amount REAL DEFAULT 0,
  total_amount REAL DEFAULT 0,
  status TEXT DEFAULT 'draft'
    CHECK(status IN ('draft','confirmed','paid')),
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);
```

### 17. purchase_items
```sql
CREATE TABLE IF NOT EXISTS purchase_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  inventory_item_id INTEGER REFERENCES inventory_items(id) ON DELETE SET NULL,
  item_name TEXT NOT NULL,
  quantity REAL NOT NULL DEFAULT 1,
  unit TEXT DEFAULT 'units',
  rate REAL NOT NULL DEFAULT 0,
  tax_percent REAL DEFAULT 0,
  total_amount REAL DEFAULT 0
);
```

### 18. settings
```sql
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
```

### 19. shifts
```sql
CREATE TABLE IF NOT EXISTS shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  opened_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  closed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  shift_name TEXT DEFAULT 'Day Shift',
  opening_time TEXT DEFAULT (datetime('now','localtime')),
  closing_time TEXT DEFAULT NULL,
  opening_cash REAL DEFAULT 0,
  closing_cash REAL DEFAULT 0,
  expected_closing_cash REAL DEFAULT 0,   -- migration 6
  cash_variance REAL DEFAULT 0,           -- migration 6
  shift_notes TEXT DEFAULT '',            -- migration 6
  notes TEXT DEFAULT ''
);
```

---

## Indexes (7)

```sql
CREATE INDEX IF NOT EXISTS idx_orders_table ON orders(table_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_bills_paid_at ON bills(paid_at);
CREATE INDEX IF NOT EXISTS idx_kot_status ON kot_tickets(status);
CREATE INDEX IF NOT EXISTS idx_bar_status ON bar_orders(status);
CREATE INDEX IF NOT EXISTS idx_inv_stock ON inventory_items(current_stock, min_stock_level);
```

> Source: `database/schema.js:232-239`

---

## Migrations (16)

> Source: `database/db.js:86-586`

| Version | Description | Key changes |
|---|---|---|
| 1 | Add pin to users | `ALTER TABLE users ADD COLUMN pin TEXT` |
| 2 | Add inventory_item_id to menu_items | Links menu to inventory |
| 3 | Add peg_size_ml to menu_items | Peg size for liquor |
| 4 | Add food/liquor split to bills | `food_subtotal`, `liquor_subtotal`, `food_gst_percent`, `food_gst_amount`, `liquor_excise_percent`, `liquor_excise_amount` |
| 5 | Add commission to inventory_items | `commission_type`, `commission_value` |
| 6 | Add cash reconciliation to shifts | `expected_closing_cash`, `cash_variance`, `shift_notes` |
| 7 | Add barcode columns | `barcode` on menu_items and inventory_items |
| 8 | Add khata columns to bills | `khata_customer_name`, `khata_status`, `collected_at`, `collected_by`, `collection_method` |
| 9 | Add store_stock + migrate | `store_stock`, migrates from current_stock |
| 10 | Add counter_stock | `counter_stock` on inventory_items |
| 11 | Add TP fields to purchases | `tp_number`, `tp_date` |
| 12 | Seed liquor inventory | 90+ Indian liquor brands (Beer/Gin/Rum/Vodka/Whisky/Wine) |
| 13 | Add category + is_liquor to menu_items | `category`, `is_liquor` columns |
| 14 | Generate liquor menu items | Auto-creates peg-sized menu items for all liquor inventory |
| 15 | Add liquor categories | Beer, Gin, Rum, Vodka, Whisky, Wine categories |
| 16 | Fix liquor menu item category_id | Fixes category_id references |

**Migration properties:**
- Idempotent (each checks `hasColumn()` before ALTER)
- Transactional (BEGIN → migrate → COMMIT / ROLLBACK)
- On failure: attempts rollback from pre-upgrade backup
- Tracked in `schema_version` table

---

## Seed data

### Default tables (10)
> Source: `database/db.js:959-995`

| Number | Capacity | Floor |
|---|---|---|
| T-01 | 2 | Ground Floor |
| T-02 | 2 | Ground Floor |
| T-03 | 2 | Ground Floor |
| T-04 | 4 | Ground Floor |
| T-05 | 4 | Ground Floor |
| T-06 | 4 | Ground Floor |
| T-07 | 4 | Ground Floor |
| T-08 | 6 | Ground Floor |
| T-09 | 6 | Ground Floor |
| T-10 | 8 | Ground Floor |

### Default menu items (19, if menu empty)
> Source: `database/db.js:588-697`

- **Starters (8):** Matki Fry, Chana Fry, Chana Garlic, Masala Papad, Roast Papad, Fry Papad, Chicken Fry, Chicken Roast
- **Main Course (11):** Methi Masala, Baigan Masala, Dal Tadka, Dal Fry, Paneer Masala, Kaju Kari, Shev Bhaji, Chicken per plate, Chicken Handi Half, Chicken Handi Full, Andakari

### Default categories (3)
- Starters (🍢), Main Course (🍛), Liquor (🥃)

### Seeded liquor brands (90+, migration 12)
> Source: `database/db.js:258-335`

Beer: Casberg, Kingfisher, Tuborg, Cannon 1000, KJ, S. BEER
Gin: Gin, Goa gin, S. GIN
Rum: Mcdowells, X5, S. RUM, Old Monk, Bacardi White
Vodka: Romanov jamun, Magic moments (jamun, choclate, cranberry, green apple, orange, plain), Empire (green apple, orange), Grandmasters (mango, strawberry, melon, lemon), Simrnoff jamun, S. VODKA
Whisky: Amber, Antiquity, Ballantian, Barrel, Black dog (centenry, gold), Black white, DR.brandy, Derby special, Dsp, Green label, Iconiq white-1-1, Jim beam, Masters delight, Oaken glow, Oaksmith (gold, silver), Oc blue, Old bombay, RSB, Rockford classic, Teachers, XCL (br, gin), Signature, Blenders Pride, Royal Stag, Imperial Blue, Officer Choice, 8PM, Director Special, Pernod, Black Dog
Wine: Khatakhat, Let's go, Red wine, Rose wine, Stylman, Zipp
XCL Rum

---

## Settings keys (verified from code)

> Source: `src/screens/Settings.jsx:108-267`, `electron/ipc/license.js`, `electron/ipc/auth.js`

| Key | Default | Purpose |
|---|---|---|
| `restaurant_name` | — | Restaurant name |
| `restaurant_address` | — | Address |
| `restaurant_phone` | — | Phone |
| `restaurant_email` | — | Email |
| `restaurant_gstin` | — | GSTIN |
| `bill_prefix` | 'BILL' | Bill number prefix |
| `bill_starting_number` | '1' | Starting bill number |
| `service_charge_enabled` | — | Enable service charge |
| `service_charge_percent` | '10' | Service charge % |
| `license_number` | — | Bar license number |
| `food_gst_percent` | '5' | Food GST % |
| `liquor_gst_percent` | '28' | Liquor GST/excise % |
| `currency_symbol` | '₹' | Currency symbol |
| `excise_licence_number` | — | FL licence number |
| `excise_licence_type` | — | FL-III, FL-BR-II, CL-III |
| `excise_district` | — | Excise zone/district |
| `excise_capacity` | — | Licensed capacity |
| `thermal_printer_name` | — | Selected printer |
| `thermal_paper_size` | — | 58mm or 80mm |
| `thermal_copies` | '1' | Number of copies |
| `thermal_auto_print` | — | Auto-print on bill |
| `receipt_footer_text` | "You made our day!..." | Custom footer |
| `owner_autologin_enabled` | 'true' | Owner auto-login |
| `session_timeout_hours` | '24' | Session duration |
| `require_pin_on_resume` | — | PIN on window resume |
| `lock_screen_after_idle` | — | Idle lock |
| `activation_key` | — | License key |
| `install_date` | — | Install date (trial calc) |
| `setup_complete` | 'false' | Setup wizard flag |
| `opening_time` | — | Restaurant opening time |
| `closing_time` | — | Restaurant closing time |
| `last_restaurant_logo` | — | Logo emoji |
| `auto_seeded` | — | Auto-seed flag |
| `menu_seeded` | — | Menu seed flag |

---

## Entity relationships

```
users ─┬─< orders >── tables
       │              └─< order_items >── menu_items >── categories
       │                              └── inventory_items
       ├─< bills >── orders
       │    └── khata fields
       ├─< shifts
       ├─< stock_movements >── inventory_items
       └─< purchases >── suppliers
                    └── purchase_items >── inventory_items

kot_tickets >── orders, tables
    └── kot_items >── menu_items

bar_orders >── orders, tables, users (bartender)
    └── bar_order_items >── menu_items

settings (standalone key-value)
schema_version (standalone)
```

---

## Database lifecycle

> Source: `database/db.js:699-1091`

1. Load sql.js with WASM path
2. Check if DB exists → validate with `isValidSQLiteDatabase()`
3. If corrupted → attempt auto-restore from backups
4. If no valid backup → preserve corrupted DB as `.corrupted.{timestamp}`
5. Load or create DB
6. Enable `PRAGMA foreign_keys = ON`
7. Run schema if empty (no tables)
8. Create pre-upgrade backup if app version changed
9. Run migrations (1-16, idempotent, transactional)
10. Insert default settings
11. Seed default tables (10 if none)
12. Run auto-seed (menu items if empty)
13. Reconcile order/table state
14. Save DB
15. Daily auto-backup (if none in 24h)
16. Cleanup temp files and old backups
17. Rotate backups (10 local, 15 Documents)

---

## Confidence

| Finding | Confidence |
|---|---|
| 19 tables, 7 indexes | High |
| 16 migrations | High |
| All enum constraints | High |
| Seed data (10 tables, 19 menu, 90+ liquor) | High |
| Settings keys inventory | High |
| kot_tickets/bar_orders not in billing flow | High |
| PINs plain text | High |
