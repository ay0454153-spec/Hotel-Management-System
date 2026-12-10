// database/db.js
const path = require('path');
const fs = require('fs');
const { app } = require('electron');
const initSqlJs = require('sql.js');

// Resolve schema path - simple relative require
const { SCHEMA } = require('./schema');
const { MIGRATIONS: phase1Migrations } = require('./phase1_foundation_migrations');
const { MIGRATIONS: phase5Migrations } = require('./phase5_purchase_migrations');
const { MIGRATIONS: phase6Migrations } = require('./phase6_billsequence_migrations');
const { MIGRATIONS: phase7Migrations } = require('./phase7_customer_groups_migrations');
const { MIGRATIONS: phase8Migrations } = require('./phase8_excise_exempt_migrations');
const { MIGRATIONS: phase10Migrations } = require('./phase10_daily_register_migrations');

// Client database file name. Installs made before the rename stored it as
// samindra.db — getDbPath/listClients adopt that file in place on first run.
const DB_FILE = 'hotel-krishiraj.db';
const LEGACY_DB_FILE = 'samindra.db';

let db = null;
let SQL = null;
// Session-pinned DB path. initDb resolves client.json ONCE; every flush,
// backup and file read afterwards must target the file we actually loaded.
// Without this, editing client.json mid-session (client switch) redirected
// debounced flushes into the NEW client's file and clobbered it (incident
// 2026-11-13: deepali image written over clients\sarovar\samindra.db).
let activeDbPath = null;

function reconcileOrderAndTableState() {
  if (!db) return;

  // NOTE: We deliberately DO NOT reset paid_at for 'billed' orders.
  // paid_at is set at bill generation time and updated again at payment completion.
  // Resetting it here would undo the bill-generation date and regress the date fix.

  // Rebuild cached table status from active order state.
  db.run("UPDATE tables SET status='available'");
  db.run(`
    UPDATE tables
    SET status='occupied'
    WHERE id IN (
      SELECT DISTINCT table_id
      FROM orders
      WHERE table_id IS NOT NULL
        AND status IN ('open','held')
    )
  `);
  db.run(`
    UPDATE tables
    SET status='billing'
    WHERE id IN (
      SELECT DISTINCT table_id
      FROM orders
      WHERE table_id IS NOT NULL
        AND status = 'billed'
    )
  `);

  // Merged member tables mirror their host. A host with linked members is
  // occupied even before its first order (party seated, not yet ordered) —
  // groups only dissolve via explicit settle/cancel/reset/unmerge. Only a
  // dangling link (host row gone) is released here.
  try {
    db.run(`
      UPDATE tables SET merged_into = NULL
      WHERE merged_into IS NOT NULL
        AND merged_into NOT IN (SELECT id FROM tables)
    `);
    db.run(`
      UPDATE tables SET status = 'occupied'
      WHERE status = 'available'
        AND id IN (SELECT DISTINCT merged_into FROM tables WHERE merged_into IS NOT NULL)
    `);
    db.run(`
      UPDATE tables
      SET status = (SELECT h.status FROM tables h WHERE h.id = tables.merged_into)
      WHERE merged_into IS NOT NULL
    `);
  } catch (e) {
    // Column arrives with migration v40 — pre-migration runs skip this step.
  }
}

// ---- Multi-client database layout --------------------------------------
// Each client owns a folder: <userData>/clients/<key>/hotel-krishiraj.db. The marker
// file <userData>/client.json {"active":"<key>"} picks which client this
// install runs. Client DBs are NEVER swapped into a shared file — the old
// single samindra.db could silently load the wrong client's data. Backups,
// being relative to the db dir, automatically stay per-client.
function getUserDataDir() {
  // SAMINDRA_DATA_DIR overrides the whole samindra root — isolated test
  // runs, staging, and recovery tooling can point elsewhere without
  // touching the live profile. Checked before app.getPath because
  // Electron resolves appData via the OS (env APPDATA is ignored).
  if (process.env.SAMINDRA_DATA_DIR) {
    const p = path.resolve(process.env.SAMINDRA_DATA_DIR)
    if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true })
    return p
  }
  const p = path.join(app.getPath('appData'), 'samindra')
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true })
  return p
}
function getClientsRoot() {
  const p = path.join(getUserDataDir(), 'clients')
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true })
  return p
}
function getClientFile() {
  return path.join(getUserDataDir(), 'client.json')
}
function getActiveClientKey() {
  try {
    const j = JSON.parse(fs.readFileSync(getClientFile(), 'utf8'))
    if (j && typeof j.active === 'string' && j.active) return j.active
  } catch (_) {}
  return null
}
function setActiveClientKey(key) {
  fs.writeFileSync(getClientFile(), JSON.stringify({ active: key }), 'utf8')
}
// [{key, name, dbPath}] — name = settings.restaurant_name read cheaply out of
// each client DB (SQL is initialized by initDb before any IPC can call this).
function listClients() {
  const root = getClientsRoot()
  const out = []
  for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue
    let dbPath = path.join(root, ent.name, DB_FILE)
    if (!fs.existsSync(dbPath)) dbPath = path.join(root, ent.name, LEGACY_DB_FILE)
    if (!fs.existsSync(dbPath)) continue
    let name = null
    try {
      if (SQL) {
        const tmp = new SQL.Database(fs.readFileSync(dbPath))
        const st = tmp.prepare("SELECT value FROM settings WHERE key='restaurant_name'")
        if (st.step()) name = st.getAsObject().value
        st.free(); tmp.close()
      }
    } catch (_) {}
    out.push({ key: ent.name, name: name || ent.name, dbPath })
  }
  return out
}
// One-time move for pre-client installs: the single <userData>/samindra.db
// becomes clients/<restaurant-slug>/hotel-krishiraj.db, its backups follow, and it
// stays the active client. Skipped once client.json exists.
function migrateLegacyDbIfNeeded() {
  const legacy = path.join(getUserDataDir(), 'samindra.db')
  if (!fs.existsSync(legacy)) return
  if (fs.existsSync(getClientFile())) return
  let slug = 'default'
  try {
    const tmp = new SQL.Database(fs.readFileSync(legacy))
    const st = tmp.prepare("SELECT value FROM settings WHERE key='restaurant_name'")
    if (st.step()) {
      slug = String(st.getAsObject().value || '')
        .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'default'
    }
    st.free(); tmp.close()
  } catch (_) {}
  const dir = path.join(getClientsRoot(), slug)
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  fs.renameSync(legacy, path.join(dir, DB_FILE))
  const bak = path.join(getUserDataDir(), 'backups')
  const bakTarget = path.join(dir, 'backups')
  if (fs.existsSync(bak) && !fs.existsSync(bakTarget)) {
    try { fs.renameSync(bak, bakTarget) } catch (_) {}
  }
  setActiveClientKey(slug)
  console.log('DB: migrated legacy samindra.db into client folder:', slug)
}

function getDbPath() {
  if (activeDbPath) return activeDbPath
  const key = getActiveClientKey() || 'default'
  const dir = path.join(getClientsRoot(), key)
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  const dbPath = path.join(dir, DB_FILE)
  // Installs made before the file was renamed still hold samindra.db —
  // adopt it in place so no data is lost on upgrade.
  const oldPath = path.join(dir, LEGACY_DB_FILE)
  if (!fs.existsSync(dbPath) && fs.existsSync(oldPath)) {
    fs.renameSync(oldPath, dbPath)
    console.log('DB: adopted legacy database file as', DB_FILE)
  }
  return dbPath
}

function getDatabasePath() {
  // In production, database code is in resources/database
  // In development, it's in the project directory
  if (process.resourcesPath) {
    return path.join(process.resourcesPath, 'database')
  }
  return path.join(__dirname, '..')
}

function getDb() {
  if (!db) {
    throw new Error('Database not initialized. Call initDb() first.');
  }
  return db;
}

function hasColumn(db, tableName, columnName) {
  const stmt = db.prepare(`PRAGMA table_info(${tableName})`)
  let found = false
  while (stmt.step()) {
    const row = stmt.getAsObject()
    if (row.name === columnName) {
      found = true
      break
    }
  }
  stmt.free()
  return found
}

function getSchemaVersion(db) {
  try {
    const stmt = db.prepare('SELECT MAX(version) as v FROM schema_version')
    if (stmt.step()) {
      const row = stmt.getAsObject()
      stmt.free()
      return row.v || 0
    }
    stmt.free()
    return 0
  } catch (e) {
    // schema_version table doesn't exist - check if this is an old database
    // that already has all the columns from migrations
    console.log('DB: schema_version table not found, checking for backward compatibility')
    return 0
  }
}

function runMigrations(db, preUpgradeBackupPath = null) {
  const migrations = [
    {
      version: 1,
      description: 'Add pin to users table',
      up: (db) => {
        if (!hasColumn(db, 'users', 'pin')) {
          db.run('ALTER TABLE users ADD COLUMN pin TEXT')
        }
      }
    },
    {
      version: 2,
      description: 'Add inventory_item_id to menu_items table',
      up: (db) => {
        if (!hasColumn(db, 'menu_items', 'inventory_item_id')) {
          db.run('ALTER TABLE menu_items ADD COLUMN inventory_item_id INTEGER REFERENCES inventory_items(id) ON DELETE SET NULL')
        }
      }
    },
    {
      version: 3,
      description: 'Add peg_size_ml to menu_items table',
      up: (db) => {
        if (!hasColumn(db, 'menu_items', 'peg_size_ml')) {
          db.run('ALTER TABLE menu_items ADD COLUMN peg_size_ml INTEGER DEFAULT NULL')
        }
      }
    },
    {
      version: 4,
      description: 'Add food/liquor split columns to bills table',
      up: (db) => {
        if (!hasColumn(db, 'bills', 'food_subtotal')) {
          db.run('ALTER TABLE bills ADD COLUMN food_subtotal REAL NOT NULL DEFAULT 0')
        }
        if (!hasColumn(db, 'bills', 'liquor_subtotal')) {
          db.run('ALTER TABLE bills ADD COLUMN liquor_subtotal REAL NOT NULL DEFAULT 0')
        }
        if (!hasColumn(db, 'bills', 'food_gst_percent')) {
          db.run('ALTER TABLE bills ADD COLUMN food_gst_percent REAL NOT NULL DEFAULT 5')
        }
        if (!hasColumn(db, 'bills', 'food_gst_amount')) {
          db.run('ALTER TABLE bills ADD COLUMN food_gst_amount REAL NOT NULL DEFAULT 0')
        }
        if (!hasColumn(db, 'bills', 'liquor_excise_percent')) {
          db.run('ALTER TABLE bills ADD COLUMN liquor_excise_percent REAL NOT NULL DEFAULT 0')
        }
        if (!hasColumn(db, 'bills', 'liquor_excise_amount')) {
          db.run('ALTER TABLE bills ADD COLUMN liquor_excise_amount REAL NOT NULL DEFAULT 0')
        }
      }
    },
    {
      version: 5,
      description: 'Add commission fields to inventory_items table',
      up: (db) => {
        if (!hasColumn(db, 'inventory_items', 'commission_type')) {
          db.run("ALTER TABLE inventory_items ADD COLUMN commission_type TEXT DEFAULT 'fixed'")
        }
        if (!hasColumn(db, 'inventory_items', 'commission_value')) {
          db.run('ALTER TABLE inventory_items ADD COLUMN commission_value REAL DEFAULT 0')
        }
      }
    },
    {
      version: 6,
      description: 'Add cash reconciliation columns to shifts table',
      up: (db) => {
        if (!hasColumn(db, 'shifts', 'expected_closing_cash')) {
          db.run('ALTER TABLE shifts ADD COLUMN expected_closing_cash REAL DEFAULT 0')
        }
        if (!hasColumn(db, 'shifts', 'cash_variance')) {
          db.run('ALTER TABLE shifts ADD COLUMN cash_variance REAL DEFAULT 0')
        }
        if (!hasColumn(db, 'shifts', 'shift_notes')) {
          db.run("ALTER TABLE shifts ADD COLUMN shift_notes TEXT DEFAULT ''")
        }
      }
    },
    {
      version: 7,
      description: 'Add barcode columns',
      up: (db) => {
        if (!hasColumn(db, 'menu_items', 'barcode')) {
          db.run('ALTER TABLE menu_items ADD COLUMN barcode TEXT DEFAULT NULL')
        }
        if (!hasColumn(db, 'inventory_items', 'barcode')) {
          db.run('ALTER TABLE inventory_items ADD COLUMN barcode TEXT DEFAULT NULL')
        }
      }
    },
    {
      version: 8,
      description: 'Add khata columns to bills table',
      up: (db) => {
        const khataColumns = [
          ['khata_customer_name', 'TEXT DEFAULT NULL'],
          ['khata_status', 'TEXT DEFAULT NULL'],
          ['collected_at', 'TEXT DEFAULT NULL'],
          ['collected_by', 'INTEGER DEFAULT NULL'],
          ['collection_method', 'TEXT DEFAULT NULL']
        ]
        for (const [col, def] of khataColumns) {
          if (!hasColumn(db, 'bills', col)) {
            db.run(`ALTER TABLE bills ADD COLUMN ${col} ${def}`)
          }
        }
      }
    },
    {
      version: 9,
      description: 'Add store_stock and migrate from current_stock',
      up: (db) => {
        if (!hasColumn(db, 'inventory_items', 'store_stock')) {
          db.run('ALTER TABLE inventory_items ADD COLUMN store_stock REAL NOT NULL DEFAULT 0')
          db.run('UPDATE inventory_items SET store_stock = current_stock WHERE store_stock = 0')
        }
      }
    },
    {
      version: 10,
      description: 'Add counter_stock to inventory_items table',
      up: (db) => {
        if (!hasColumn(db, 'inventory_items', 'counter_stock')) {
          db.run('ALTER TABLE inventory_items ADD COLUMN counter_stock REAL NOT NULL DEFAULT 0')
        }
      }
    },
    {
      version: 11,
      description: 'Add TP compliance fields to purchases table',
      up: (db) => {
        if (!hasColumn(db, 'purchases', 'tp_number')) {
          db.run("ALTER TABLE purchases ADD COLUMN tp_number TEXT DEFAULT ''")
        }
        if (!hasColumn(db, 'purchases', 'tp_date')) {
          db.run("ALTER TABLE purchases ADD COLUMN tp_date TEXT DEFAULT ''")
        }
      }
    },
    {
      version: 12,
      description: 'Seed missing liquor inventory items for F.L.R. compliance',
      up: (db) => {
        // Get existing inventory items to avoid duplicates
        const existingStmt = db.prepare('SELECT name FROM inventory_items')
        const existingItems = new Set()
        while(existingStmt.step()) {
          existingItems.add(existingStmt.getAsObject().name.toLowerCase())
        }
        existingStmt.free()

        // Missing liquor items from F.L.R. report
        const missingLiquor = [
          // BEER
          { name: 'Casberg', category: 'Beer', bottle_size_ml: 650, cost_per_unit: 120, commission_value: 30 },
          { name: 'Kingfisher', category: 'Beer', bottle_size_ml: 650, cost_per_unit: 130, commission_value: 30 },
          { name: 'Tuborg', category: 'Beer', bottle_size_ml: 500, cost_per_unit: 110, commission_value: 30 },
          { name: 'Cannon 1000', category: 'Beer', bottle_size_ml: 1000, cost_per_unit: 180, commission_value: 40 },
          { name: 'KJ', category: 'Beer', bottle_size_ml: 650, cost_per_unit: 125, commission_value: 30 },
          { name: 'S. BEER', category: 'Beer', bottle_size_ml: 650, cost_per_unit: 120, commission_value: 30 },
          // GIN
          { name: 'Gin', category: 'Gin', bottle_size_ml: 750, cost_per_unit: 450, commission_value: 100 },
          { name: 'Goa gin', category: 'Gin', bottle_size_ml: 750, cost_per_unit: 380, commission_value: 80 },
          { name: 'S. GIN', category: 'Gin', bottle_size_ml: 750, cost_per_unit: 400, commission_value: 90 },
          // RUM
          { name: 'Mcdowells', category: 'Rum', bottle_size_ml: 750, cost_per_unit: 350, commission_value: 80 },
          { name: 'X5', category: 'Rum', bottle_size_ml: 750, cost_per_unit: 420, commission_value: 100 },
          { name: 'S. RUM', category: 'Rum', bottle_size_ml: 750, cost_per_unit: 380, commission_value: 90 },
          { name: 'Old Monk', category: 'Rum', bottle_size_ml: 750, cost_per_unit: 320, commission_value: 70 },
          { name: 'Bacardi White', category: 'Rum', bottle_size_ml: 750, cost_per_unit: 380, commission_value: 85 },
          // VODKA
          { name: 'Romanov jamun', category: 'Vodka', bottle_size_ml: 750, cost_per_unit: 450, commission_value: 100 },
          { name: 'Magic moments jamun', category: 'Vodka', bottle_size_ml: 750, cost_per_unit: 480, commission_value: 110 },
          { name: 'Magic moments choclate', category: 'Vodka', bottle_size_ml: 750, cost_per_unit: 500, commission_value: 120 },
          { name: 'Magic moments cranberry', category: 'Vodka', bottle_size_ml: 750, cost_per_unit: 520, commission_value: 120 },
          { name: 'Magic moments green apple', category: 'Vodka', bottle_size_ml: 750, cost_per_unit: 510, commission_value: 120 },
          { name: 'Magic moments orange', category: 'Vodka', bottle_size_ml: 750, cost_per_unit: 490, commission_value: 110 },
          { name: 'Magic moments plain', category: 'Vodka', bottle_size_ml: 750, cost_per_unit: 460, commission_value: 100 },
          { name: 'Empire green apple', category: 'Vodka', bottle_size_ml: 750, cost_per_unit: 550, commission_value: 130 },
          { name: 'Empire orange', category: 'Vodka', bottle_size_ml: 750, cost_per_unit: 540, commission_value: 130 },
          { name: 'Grandmasters mango', category: 'Vodka', bottle_size_ml: 750, cost_per_unit: 580, commission_value: 140 },
          { name: 'Grandmasters strawberry', category: 'Vodka', bottle_size_ml: 750, cost_per_unit: 590, commission_value: 140 },
          { name: 'Grandmasters melon', category: 'Vodka', bottle_size_ml: 750, cost_per_unit: 570, commission_value: 130 },
          { name: 'Grandmasters lemon', category: 'Vodka', bottle_size_ml: 750, cost_per_unit: 560, commission_value: 130 },
          { name: 'Simrnoff jamun', category: 'Vodka', bottle_size_ml: 750, cost_per_unit: 520, commission_value: 120 },
          { name: 'S. VODKA', category: 'Vodka', bottle_size_ml: 750, cost_per_unit: 450, commission_value: 100 },
          // WHISKY
          { name: 'Amber', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 680, commission_value: 150 },
          { name: 'Antiquity', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 720, commission_value: 160 },
          { name: 'Ballantian', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 850, commission_value: 190 },
          { name: 'Barrel', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 580, commission_value: 130 },
          { name: 'Black dog centenry', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 1200, commission_value: 250 },
          { name: 'Black dog gold', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 950, commission_value: 200 },
          { name: 'Black white', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 620, commission_value: 140 },
          { name: 'DR.brandy', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 550, commission_value: 120 },
          { name: 'Derby special', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 480, commission_value: 110 },
          { name: 'Dsp', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 520, commission_value: 120 },
          { name: 'Green label', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 780, commission_value: 170 },
          { name: 'Iconiq white-1-1', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 1500, commission_value: 300 },
          { name: 'Jim beam', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 890, commission_value: 190 },
          { name: 'Masters delight', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 650, commission_value: 140 },
          { name: 'Oaken glow', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 920, commission_value: 200 },
          { name: 'Oaksmith gold', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 880, commission_value: 190 },
          { name: 'Oaksmith silver', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 820, commission_value: 180 },
          { name: 'Oc blue', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 750, commission_value: 160 },
          { name: 'Old bombay', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 690, commission_value: 150 },
          { name: 'RSB', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 540, commission_value: 120 },
          { name: 'Rockford classic', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 760, commission_value: 170 },
          { name: 'Teachers', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 870, commission_value: 190 },
          { name: 'XCL br', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 950, commission_value: 200 },
          { name: 'XCL gin', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 720, commission_value: 160 },
          { name: 'Signature', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 620, commission_value: 140 },
          { name: 'Blenders Pride', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 580, commission_value: 130 },
          { name: 'Royal Stag', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 540, commission_value: 120 },
          { name: 'Imperial Blue', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 480, commission_value: 110 },
          { name: 'Officer Choice', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 460, commission_value: 100 },
          { name: '8PM', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 520, commission_value: 115 },
          { name: 'Director Special', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 500, commission_value: 110 },
          { name: 'Pernod', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 560, commission_value: 125 },
          { name: 'Black Dog', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 680, commission_value: 150 },
          // WINE
          { name: 'Khatakhat', category: 'Wine', bottle_size_ml: 750, cost_per_unit: 380, commission_value: 80 },
          { name: 'Let\'s go', category: 'Wine', bottle_size_ml: 750, cost_per_unit: 420, commission_value: 90 },
          { name: 'Red wine', category: 'Wine', bottle_size_ml: 750, cost_per_unit: 450, commission_value: 100 },
          { name: 'Rose wine', category: 'Wine', bottle_size_ml: 750, cost_per_unit: 480, commission_value: 110 },
          { name: 'Stylman', category: 'Wine', bottle_size_ml: 750, cost_per_unit: 520, commission_value: 120 },
          { name: 'Zipp', category: 'Wine', bottle_size_ml: 750, cost_per_unit: 400, commission_value: 90 },
          // XCL RUM
          { name: 'XCL rum', category: 'Rum', bottle_size_ml: 750, cost_per_unit: 850, commission_value: 180 },
        ]

        const insertStmt = db.prepare(`
          INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, min_stock_level, cost_per_unit, is_liquor, bottle_size_ml, commission_type, commission_value)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)

        let addedCount = 0
        for (const item of missingLiquor) {
          const normalizedName = item.name.toLowerCase()
          if (existingItems.has(normalizedName)) {
            continue
          }

          insertStmt.run([
            item.name,
            item.category,
            0, // current_stock
            0, // store_stock
            0, // counter_stock
            'bottles', // unit
            2, // min_stock_level
            item.cost_per_unit,
            1, // is_liquor
            item.bottle_size_ml,
            'fixed', // commission_type
            item.commission_value
          ])
          addedCount++
        }

        insertStmt.free()
        console.log('DB: migration 12 added ' + addedCount + ' liquor inventory items')
      }
    },
    {
      version: 13,
      description: 'Add category and is_liquor columns to menu_items for liquor family tracking',
      up: (db) => {
        if (!hasColumn(db, 'menu_items', 'category')) {
          db.run('ALTER TABLE menu_items ADD COLUMN category TEXT DEFAULT NULL')
          console.log('DB: migration 13 added category column to menu_items')
        }
        if (!hasColumn(db, 'menu_items', 'is_liquor')) {
          db.run('ALTER TABLE menu_items ADD COLUMN is_liquor INTEGER DEFAULT 0')
          console.log('DB: migration 13 added is_liquor column to menu_items')
        }
      }
    },
    {
      version: 14,
      description: 'Generate menu items for all liquor inventory with standard peg sizes',
      up: (db) => {
        // Standard peg sizes per category
        const pegSizes = {
          'Beer': [330, 500, 650, 1000],
          'Gin': [60, 90, 180, 375, 750],
          'Rum': [60, 90, 180, 375, 750],
          'Vodka': [60, 90, 180, 375, 750],
          'Whisky': [60, 90, 180, 375, 750],
          'Wine': [180, 375, 750]
        }

        // Get all liquor inventory items
        const inventoryStmt = db.prepare('SELECT id, name, category, cost_per_unit, commission_value FROM inventory_items WHERE is_liquor = 1')
        const inventoryItems = []
        while(inventoryStmt.step()) {
          inventoryItems.push(inventoryStmt.getAsObject())
        }
        inventoryStmt.free()

        // Get existing menu items to avoid duplicates
        const existingMenuStmt = db.prepare('SELECT name FROM menu_items')
        const existingMenuItems = new Set()
        while(existingMenuStmt.step()) {
          existingMenuItems.add(existingMenuStmt.getAsObject().name.toLowerCase())
        }
        existingMenuStmt.free()

        // Calculate selling price based on cost + commission
        function calculateSellingPrice(cost, commission, bottleSize, pegSize) {
          const costPerMl = cost / bottleSize
          const pegCost = costPerMl * pegSize
          return Math.round(pegCost + commission)
        }

        const insertStmt = db.prepare(`
          INSERT INTO menu_items (name, category, price, inventory_item_id, peg_size_ml, is_liquor)
          VALUES (?, ?, ?, ?, ?, 1)
        `)

        let addedCount = 0
        for (const item of inventoryItems) {
          const sizes = pegSizes[item.category] || [60, 90, 180, 375, 750]

          for (const size of sizes) {
            const menuName = `${item.name} ${size}ml`
            const normalizedName = menuName.toLowerCase()

            if (existingMenuItems.has(normalizedName)) {
              continue
            }

            const price = calculateSellingPrice(
              item.cost_per_unit,
              item.commission_value,
              750, // default bottle size
              size
            )

            insertStmt.run([
              menuName,
              item.category,
              price,
              item.id,
              size
            ])
            addedCount++
          }
        }

        insertStmt.free()
        console.log('DB: migration 14 added ' + addedCount + ' liquor menu items')
      }
    },
    {
      version: 15,
      description: 'Add liquor categories to categories table and set all liquor items to Liquor category',
      up: (db) => {
        // Add liquor categories if they don't exist
        const liquorCategories = [
          { name: 'Beer', icon: '🍺', sort_order: 4 },
          { name: 'Gin', icon: '🍸', sort_order: 5 },
          { name: 'Rum', icon: '🥃', sort_order: 6 },
          { name: 'Vodka', icon: '🧊', sort_order: 7 },
          { name: 'Whisky', icon: '🥃', sort_order: 8 },
          { name: 'Wine', icon: '🍷', sort_order: 9 }
        ]

        const categoryInsertStmt = db.prepare(`
          INSERT OR IGNORE INTO categories (name, icon, sort_order)
          VALUES (?, ?, ?)
        `)

        for (const cat of liquorCategories) {
          categoryInsertStmt.run([cat.name, cat.icon, cat.sort_order])
        }
        categoryInsertStmt.free()

        // Get Liquor category ID
        const liquorCatStmt = db.prepare("SELECT id FROM categories WHERE name = 'Liquor'")
        let liquorCatId = null
        if (liquorCatStmt.step()) {
          liquorCatId = liquorCatStmt.getAsObject().id
        }
        liquorCatStmt.free()

        // Update all liquor menu items to have category_id = Liquor category
        // Keep the 'category' field for family filtering
        if (liquorCatId) {
          const updateStmt = db.prepare(`
            UPDATE menu_items
            SET category_id = ?
            WHERE category IN ('Beer', 'Gin', 'Rum', 'Vodka', 'Whisky', 'Wine')
          `)
          updateStmt.run([liquorCatId])
          updateStmt.free()
        }

        console.log('DB: migration 15 added liquor categories and set all liquor items to Liquor category')
      }
    },
    {
      version: 16,
      description: 'Fix liquor menu items to have category_id = Liquor category for existing databases',
      up: (db) => {
        // Get Liquor category ID
        const liquorCatStmt = db.prepare("SELECT id FROM categories WHERE name = 'Liquor'")
        let liquorCatId = null
        if (liquorCatStmt.step()) {
          liquorCatId = liquorCatStmt.getAsObject().id
        }
        liquorCatStmt.free()

        // Update all liquor menu items to have category_id = Liquor category
        // This fixes databases that already have Migration 15 with wrong category_ids
        if (liquorCatId) {
          const updateStmt = db.prepare(`
            UPDATE menu_items
            SET category_id = ?
            WHERE category IN ('Beer', 'Gin', 'Rum', 'Vodka', 'Whisky', 'Wine')
          `)
          updateStmt.run([liquorCatId])
          updateStmt.free()
        }

        console.log('DB: migration 16 fixed liquor menu items to have category_id = Liquor category')
      }
    },
    ...phase1Migrations,
    ...phase5Migrations,
    {
      version: 19,
      description: 'Add order_type and customer/delivery fields to orders table',
      up: (db) => {
        if (!hasColumn(db, 'orders', 'order_type')) {
          db.run("ALTER TABLE orders ADD COLUMN order_type TEXT NOT NULL DEFAULT 'dine_in' CHECK(order_type IN ('dine_in','takeaway','delivery'))")
        }
        if (!hasColumn(db, 'orders', 'customer_name')) {
          db.run('ALTER TABLE orders ADD COLUMN customer_name TEXT DEFAULT NULL')
        }
        if (!hasColumn(db, 'orders', 'customer_phone')) {
          db.run('ALTER TABLE orders ADD COLUMN customer_phone TEXT DEFAULT NULL')
        }
        if (!hasColumn(db, 'orders', 'delivery_address')) {
          db.run('ALTER TABLE orders ADD COLUMN delivery_address TEXT DEFAULT NULL')
        }
      }
    },
    {
      version: 20,
      description: 'Excise classification: excise_class + origin on inventory_items, reason on stock_movements',
      up: (db) => {
        if (!hasColumn(db, 'inventory_items', 'excise_class')) {
          db.run("ALTER TABLE inventory_items ADD COLUMN excise_class TEXT DEFAULT NULL")
        }
        if (!hasColumn(db, 'inventory_items', 'origin')) {
          db.run("ALTER TABLE inventory_items ADD COLUMN origin TEXT DEFAULT NULL")
        }
        if (!hasColumn(db, 'stock_movements', 'reason')) {
          db.run("ALTER TABLE stock_movements ADD COLUMN reason TEXT DEFAULT NULL")
        }
      }
    },
    {
      version: 21,
      description: 'TP/Purchase expansion: SCM + transport + payment fields on purchases, TP line detail on purchase_items, TP fields on inventory_items/suppliers',
      up: (db) => {
        // inventory_items — TP item fields
        if (!hasColumn(db, 'inventory_items', 'case_size')) {
          db.run("ALTER TABLE inventory_items ADD COLUMN case_size INTEGER DEFAULT NULL")
        }
        if (!hasColumn(db, 'inventory_items', 'mrp')) {
          db.run("ALTER TABLE inventory_items ADD COLUMN mrp REAL DEFAULT NULL")
        }
        if (!hasColumn(db, 'inventory_items', 'abv_percent')) {
          db.run("ALTER TABLE inventory_items ADD COLUMN abv_percent REAL DEFAULT NULL")
        }
        if (!hasColumn(db, 'inventory_items', 'scm_item_code')) {
          db.run("ALTER TABLE inventory_items ADD COLUMN scm_item_code TEXT DEFAULT NULL")
        }
        // suppliers — SCM party fields
        if (!hasColumn(db, 'suppliers', 'scm_party_code')) {
          db.run("ALTER TABLE suppliers ADD COLUMN scm_party_code TEXT DEFAULT NULL")
        }
        if (!hasColumn(db, 'suppliers', 'district')) {
          db.run("ALTER TABLE suppliers ADD COLUMN district TEXT DEFAULT NULL")
        }
        // guest_orders — versioned migration v114 creates it, but client DBs
        // AHEAD of 114 (different schema tracks) skip that path entirely.
        // IF NOT EXISTS keeps this a no-op wherever the migration already ran.
        db.run(`CREATE TABLE IF NOT EXISTS guest_orders (
          id         INTEGER PRIMARY KEY AUTOINCREMENT,
          table_id   INTEGER NOT NULL,
          items      TEXT NOT NULL,
          notes      TEXT,
          status     TEXT NOT NULL DEFAULT 'pending',
          order_id   INTEGER,
          created_at TEXT DEFAULT (datetime('now','localtime')),
          updated_at TEXT DEFAULT (datetime('now','localtime'))
        )`)

        // purchases — TP header + inward + payment + transporter block
        const purchaseCols = [
          ['manual_tp_no', 'TEXT DEFAULT NULL'],
          ['received_date', 'TEXT DEFAULT NULL'],
          ['inward_no', 'TEXT DEFAULT NULL'],
          ['inward_date', 'TEXT DEFAULT NULL'],
          ['paid_amount', 'REAL DEFAULT 0'],
          ['discount_amount', 'REAL DEFAULT 0'],
          ['tcs_percent', 'REAL DEFAULT 0'],
          ['extra_charges', 'REAL DEFAULT 0'],
          ['round_off', 'REAL DEFAULT 0'],
          ['transporter_name', 'TEXT DEFAULT NULL'],
          ['transporter_address', 'TEXT DEFAULT NULL'],
          ['transporter_route', 'TEXT DEFAULT NULL'],
          ['vehicle_no', 'TEXT DEFAULT NULL'],
          ['driver_name', 'TEXT DEFAULT NULL'],
          ['driver_mobile', 'TEXT DEFAULT NULL'],
          ['driver_license', 'TEXT DEFAULT NULL'],
          ['transporter_city', 'TEXT DEFAULT NULL'],
        ]
        for (const [col, def] of purchaseCols) {
          if (!hasColumn(db, 'purchases', col)) {
            db.run(`ALTER TABLE purchases ADD COLUMN ${col} ${def}`)
          }
        }
        // purchase_items — TP line detail
        const itemCols = [
          ['tp_no', 'TEXT DEFAULT NULL'],
          ['qty_cases', 'REAL DEFAULT NULL'],
          ['batch_no', 'TEXT DEFAULT NULL'],
          ['mfg_month', 'TEXT DEFAULT NULL'],
          ['mrp', 'REAL DEFAULT NULL'],
        ]
        for (const [col, def] of itemCols) {
          if (!hasColumn(db, 'purchase_items', col)) {
            db.run(`ALTER TABLE purchase_items ADD COLUMN ${col} ${def}`)
          }
        }
      }
    },
    {
      version: 22,
      description: 'Customers entity: name/phone/address + permit-holder fields; orders.customer_id link',
      up: (db) => {
        // Customer identity was previously free-text (khata_customer_name on
        // bills, customer_name on orders). This introduces a real entity so
        // khata, delivery and permit-holder workflows share one record.
        db.run(`
          CREATE TABLE IF NOT EXISTS customers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            phone TEXT DEFAULT '',
            address TEXT DEFAULT '',
            permit_holder INTEGER NOT NULL DEFAULT 0,
            permit_number TEXT DEFAULT NULL,
            notes TEXT DEFAULT '',
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
          )
        `)
        db.run('CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone)')
        // Optional link from an order to a customer record. Existing
        // customer_name/phone/delivery_address columns remain the operator-
        // facing fields; customer_id is populated when a saved customer is
        // picked. Nullable — no backfill, no behaviour change.
        if (!hasColumn(db, 'orders', 'customer_id')) {
          db.run('ALTER TABLE orders ADD COLUMN customer_id INTEGER DEFAULT NULL REFERENCES customers(id) ON DELETE SET NULL')
        }
      }
    },
    {
      version: 23,
      description: 'Tax profiles + components, recipes + ingredients, raw-material units, import tracking',
      up: (db) => {
        // ---- Configurable tax profiles ----
        // A profile is a named rate composed of itemized components
        // (e.g. GST 5% = CGST 2.5% + SGST 2.5%). Categories map to a
        // profile; unmapped categories fall back to the flat
        // food_gst_percent / liquor_gst_percent settings.
        db.run(`
          CREATE TABLE IF NOT EXISTS tax_profiles (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            total_percent REAL NOT NULL DEFAULT 0,
            is_active INTEGER NOT NULL DEFAULT 1,
            is_default INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
          )
        `);
        db.run(`
          CREATE TABLE IF NOT EXISTS tax_profile_components (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            profile_id INTEGER NOT NULL REFERENCES tax_profiles(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            percent REAL NOT NULL DEFAULT 0,
            sort_order INTEGER NOT NULL DEFAULT 0
          )
        `);
        db.run('CREATE INDEX IF NOT EXISTS idx_tax_components_profile ON tax_profile_components(profile_id)');

        // Seed standard profiles only when the table is empty — never
        // overwrite operator-configured profiles.
        const tpCount = db.prepare('SELECT COUNT(*) as c FROM tax_profiles');
        tpCount.step();
        const hasProfiles = (tpCount.getAsObject().c || 0) > 0;
        tpCount.free();
        if (!hasProfiles) {
          const insP = db.prepare('INSERT INTO tax_profiles (name, total_percent, is_default) VALUES (?, ?, ?)');
          const insC = db.prepare('INSERT INTO tax_profile_components (profile_id, name, percent, sort_order) VALUES (?, ?, ?, ?)');
          const seed = (name, total, isDefault, comps) => {
            insP.run([name, total, isDefault]);
            const idStmt = db.prepare('SELECT last_insert_rowid() as id');
            idStmt.step();
            const pid = idStmt.getAsObject().id;
            idStmt.free();
            comps.forEach((c, i) => insC.run([pid, c[0], c[1], i]));
          };
          seed('GST 5%', 5, 1, [['CGST', 2.5], ['SGST', 2.5]]);
          seed('GST 18%', 18, 0, [['CGST', 9], ['SGST', 9]]);
          seed('GST 28%', 28, 0, [['CGST', 14], ['SGST', 14]]);
          seed('No Tax', 0, 0, []);
          insP.free();
          insC.free();
        }

        if (!hasColumn(db, 'categories', 'tax_profile_id')) {
          db.run('ALTER TABLE categories ADD COLUMN tax_profile_id INTEGER DEFAULT NULL REFERENCES tax_profiles(id) ON DELETE SET NULL')
        }
        if (!hasColumn(db, 'bills', 'tax_profile_id')) {
          db.run('ALTER TABLE bills ADD COLUMN tax_profile_id INTEGER DEFAULT NULL REFERENCES tax_profiles(id) ON DELETE SET NULL')
        }
        if (!hasColumn(db, 'bills', 'tax_breakdown')) {
          db.run("ALTER TABLE bills ADD COLUMN tax_breakdown TEXT DEFAULT NULL")
        }

        // ---- Recipes / BOM ----
        // Menu Item -> Recipe -> Recipe Ingredients -> Raw Material
        // (inventory_items). Relational, not JSON.
        db.run(`
          CREATE TABLE IF NOT EXISTS recipes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            menu_item_id INTEGER NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
            name TEXT DEFAULT '',
            is_active INTEGER NOT NULL DEFAULT 1,
            source TEXT DEFAULT '',
            source_item_id TEXT DEFAULT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
          )
        `);
        db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_recipes_menu_item ON recipes(menu_item_id)');
        db.run(`
          CREATE TABLE IF NOT EXISTS recipe_ingredients (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
            inventory_item_id INTEGER REFERENCES inventory_items(id) ON DELETE SET NULL,
            quantity REAL NOT NULL DEFAULT 0,
            unit TEXT DEFAULT '',
            source_name TEXT DEFAULT '',
            sort_order INTEGER NOT NULL DEFAULT 0
          )
        `);
        db.run('CREATE INDEX IF NOT EXISTS idx_recipe_ing_recipe ON recipe_ingredients(recipe_id)');
        db.run('CREATE INDEX IF NOT EXISTS idx_recipe_ing_item ON recipe_ingredients(inventory_item_id)');

        // ---- Raw-material purchase/consumption units ----
        // Client model: purchase in Purchase Unit, consume in Consumption
        // Unit, 1 purchase unit = conversion_qty consumption units.
        // Stock for kitchen items is tracked in the consumption unit.
        const invCols = [
          ['purchase_unit', 'TEXT DEFAULT NULL'],
          ['consumption_unit', 'TEXT DEFAULT NULL'],
          ['conversion_qty', 'REAL DEFAULT NULL'],
        ];
        for (const [col, def] of invCols) {
          if (!hasColumn(db, 'inventory_items', col)) {
            db.run(`ALTER TABLE inventory_items ADD COLUMN ${col} ${def}`)
          }
        }

        // ---- Import traceability on menu_items ----
        if (!hasColumn(db, 'menu_items', 'external_id')) {
          db.run('ALTER TABLE menu_items ADD COLUMN external_id TEXT DEFAULT NULL')
        }
        if (!hasColumn(db, 'menu_items', 'import_source')) {
          db.run('ALTER TABLE menu_items ADD COLUMN import_source TEXT DEFAULT NULL')
        }
      }
    },
    {
      version: 24,
      description: 'bills.customer_id — link Khata/bills to the customers table',
      up: (db) => {
        // Links a bill (and its Khata record) to a customers row. Populated
        // from orders.customer_id at bill generation; the khata flow may
        // override it when a customer is picked. Historical bills keep
        // khata_customer_name free-text — never rewritten.
        if (!hasColumn(db, 'bills', 'customer_id')) {
          db.run('ALTER TABLE bills ADD COLUMN customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL')
        }
      }
    },
    {
      version: 25,
      description: 'customers lifecycle fields + bills immutable customer snapshot',
      up: (db) => {
        // customers: soft-deactivation + audit timestamp. Existing rows stay
        // valid (is_active defaults to 1).
        if (!hasColumn(db, 'customers', 'updated_at')) {
          db.run("ALTER TABLE customers ADD COLUMN updated_at TEXT DEFAULT NULL")
        }
        if (!hasColumn(db, 'customers', 'is_active')) {
          db.run('ALTER TABLE customers ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1')
        }
        // bills: immutable customer snapshot. A customer can later change
        // name/phone/address — historical bills must keep the values captured
        // at bill time. customer_id remains the link; these are the snapshot.
        const snapCols = [
          ['customer_name', 'TEXT DEFAULT NULL'],
          ['customer_phone', 'TEXT DEFAULT NULL'],
          ['customer_address', 'TEXT DEFAULT NULL'],
        ];
        for (const [col, def] of snapCols) {
          if (!hasColumn(db, 'bills', col)) {
            db.run(`ALTER TABLE bills ADD COLUMN ${col} ${def}`)
          }
        }
      }
    },
    ...phase6Migrations,
    ...phase7Migrations,
    ...phase8Migrations,
    {
      version: 29,
      description: 'menu_items.short_code — free-text short code, searchable in POS + menu screens',
      up: (db) => {
        if (!hasColumn(db, 'menu_items', 'short_code')) {
          db.run('ALTER TABLE menu_items ADD COLUMN short_code TEXT')
        }
      }
    },
    {
      version: 30,
      description: 'categories.item_type — bar/kitchen split so item forms can filter categories',
      up: (db) => {
        if (!hasColumn(db, 'categories', 'item_type')) {
          db.run("ALTER TABLE categories ADD COLUMN item_type TEXT NOT NULL DEFAULT 'kitchen'")
        }
        // A category is 'bar' when it holds any liquor menu item (flagged on
        // the item itself or via its linked inventory item).
        db.run(`UPDATE categories SET item_type='bar' WHERE id IN (
          SELECT DISTINCT mi.category_id FROM menu_items mi
          LEFT JOIN inventory_items ii ON mi.inventory_item_id = ii.id
          WHERE mi.category_id IS NOT NULL AND (mi.is_liquor = 1 OR ii.is_liquor = 1)
        )`)
      }
    },
    {
      version: 31,
      description: 'inventory_items.counter_par + counter_auto — per-brand counter par level and opt-in auto-replenish',
      up: (db) => {
        // counter_par: bottles to keep at the counter. NULL = no rule —
        // item stays fully manual. counter_auto=1 lets consumption dips
        // auto-issue from store up to par. Both default off: existing data
        // sees zero behavior change.
        if (!hasColumn(db, 'inventory_items', 'counter_par')) {
          db.run('ALTER TABLE inventory_items ADD COLUMN counter_par REAL')
        }
        if (!hasColumn(db, 'inventory_items', 'counter_auto')) {
          db.run('ALTER TABLE inventory_items ADD COLUMN counter_auto INTEGER NOT NULL DEFAULT 0')
        }
      }
    },
    {
      version: 32,
      description: 'inventory_items.display_name — short operator-facing name; name stays the legal/excise name (NULL = fallback to name)',
      up: (db) => {
        if (!hasColumn(db, 'inventory_items', 'display_name')) {
          db.run('ALTER TABLE inventory_items ADD COLUMN display_name TEXT DEFAULT NULL')
        }
      }
    },
    {
      version: 33,
      description: 'scm_code_map — SCM portal verbatim brand/size labels per local item code (feeds Multiple Sales Entry xlsx export)',
      up: (db) => {
        db.run(`CREATE TABLE IF NOT EXISTS scm_code_map (
          code TEXT PRIMARY KEY,
          brand TEXT DEFAULT '',
          size_label TEXT DEFAULT '',
          size_ml INTEGER DEFAULT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        )`)
      }
    },
    {
      version: 35,
      description: 'shifts.cash_withdrawn + cash_carried — end-of-day cash settlement split',
      up: (db) => {
        if (!hasColumn(db, 'shifts', 'cash_withdrawn')) {
          db.run('ALTER TABLE shifts ADD COLUMN cash_withdrawn REAL DEFAULT 0')
        }
        if (!hasColumn(db, 'shifts', 'cash_carried')) {
          db.run('ALTER TABLE shifts ADD COLUMN cash_carried REAL DEFAULT 0')
        }
      }
    },
    {
      version: 36,
      description: 'expenses + expense_categories — money-out register with bill attachments and shift-linked cash outs',
      up: (db) => {
        db.run(`CREATE TABLE IF NOT EXISTS expense_categories (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL UNIQUE,
          is_active INTEGER NOT NULL DEFAULT 1,
          sort_order INTEGER NOT NULL DEFAULT 0
        )`)
        db.run(`CREATE TABLE IF NOT EXISTS expenses (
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
        )`)
        db.run(`CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date)`)
        db.run(`CREATE INDEX IF NOT EXISTS idx_expenses_category ON expenses(category_id)`)
        db.run(`CREATE INDEX IF NOT EXISTS idx_expenses_status ON expenses(status)`)
        db.run(`CREATE INDEX IF NOT EXISTS idx_expenses_shift ON expenses(shift_id)`)

        const seeds = [
          'Staff Salary', 'Staff Advance', 'Rent', 'Electricity', 'Water',
          'Gas / Fuel', 'Repairs & Maintenance', 'Cleaning & Housekeeping',
          'Transport', 'Marketing', 'Licence & Fees', 'Crockery & Consumables',
          'Miscellaneous', 'Petty Cash'
        ]
        seeds.forEach((name, i) => {
          db.run(`INSERT OR IGNORE INTO expense_categories (name, sort_order) VALUES (?, ?)`, [name, i])
        })
      }
    },
    {
      version: 37,
      description: 'menu_items.recipe_exempt — items that never consume stock (packaged goods, ready-serve)',
      up: (db) => {
        if (!hasColumn(db, 'menu_items', 'recipe_exempt')) {
          db.run(`ALTER TABLE menu_items ADD COLUMN recipe_exempt INTEGER NOT NULL DEFAULT 0`);
        }
      }
    },
    {
      // Case-size backfill + bottle_size_ml repair. Case counts are
      // excise-standard by bottle size (CSBC/Telangana landing lists):
      // 750ml→12, 375ml→24, 180ml→48, 500ml beer→24, 650ml beer→12,
      // 330/275ml→24 (imported 330ml like Corona/Heineken→12),
      // 200ml→24 except Jameson→30. Sizes <150ml (nips/pour SKUs) left unset.
      version: 38,
      description: 'inventory case_size backfill + bottle_size_ml name-mismatch repair',
      up: (db) => {
        const CASE_BY_ML = {
          2000: 6,
          1000: 12, 900: 12,
          750: 12, 720: 12, 700: 12,
          500: 24, 440: 24, 400: 24, 375: 24, 360: 24, 355: 24, 350: 24, 340: 24,
          330: 24, 325: 24, 300: 24, 280: 24, 275: 24, 250: 24, 220: 24,
          200: 24, 187: 24,
          180: 48, 170: 48, 150: 48, 125: 48, 120: 48,
        }
        if (!hasColumn(db, 'inventory_items', 'case_size')) {
          db.run(`ALTER TABLE inventory_items ADD COLUMN case_size INTEGER DEFAULT NULL`)
        }

        const items = []
        const stmt = db.prepare(`SELECT id, name, bottle_size_ml, case_size, origin FROM inventory_items WHERE is_liquor=1`)
        while (stmt.step()) items.push(stmt.getAsObject())
        stmt.free()

        const sizeStmt = db.prepare(`UPDATE inventory_items SET bottle_size_ml=? WHERE id=?`)
        const caseStmt = db.prepare(`UPDATE inventory_items SET case_size=? WHERE id=?`)

        items.forEach(it => {
          // Last "<n>ml" token in the name wins (same rule as the Sep-21 backfill).
          let nameMl = null
          const matches = String(it.name || '').match(/(\d+)\s*ml/gi)
          if (matches) {
            const last = matches[matches.length - 1]
            const m = last.match(/(\d+)/)
            if (m) nameMl = Number(m[1])
          }
          if (nameMl && nameMl !== it.bottle_size_ml) {
            sizeStmt.run([nameMl, it.id])
          }
          const ml = nameMl || it.bottle_size_ml || 0
          if (it.case_size == null && ml >= 150) {
            const n = String(it.name || '').toLowerCase()
            let cs = CASE_BY_ML[ml] || null
            if (ml === 200 && n.includes('jameson')) cs = 30
            if (ml === 330 && String(it.origin || '').toLowerCase() === 'imp') cs = 12
            if (cs) caseStmt.run([cs, it.id])
          }
        })
        sizeStmt.free()
        caseStmt.free()
      }
    },
    {
      version: 39,
      description: 'recipes.yield_servings — ingredient qtys are per batch; consumption = qty/yield per serving',
      up: (db) => {
        if (!hasColumn(db, 'recipes', 'yield_servings')) {
          db.run(`ALTER TABLE recipes ADD COLUMN yield_servings REAL NOT NULL DEFAULT 1`)
        }
      }
    },
    {
      version: 40,
      description: 'tables.merged_into — table-group merge: member tables link to a host table, share its order/bill and status',
      up: (db) => {
        if (!hasColumn(db, 'tables', 'merged_into')) {
          db.run(`ALTER TABLE tables ADD COLUMN merged_into INTEGER NULL`)
        }
      }
    },
    {
      version: 41,
      description: 'bills.table_label — snapshot of merged-table group ("G5 + G6") at bill time; NULL for single tables',
      up: (db) => {
        if (!hasColumn(db, 'bills', 'table_label')) {
          db.run(`ALTER TABLE bills ADD COLUMN table_label TEXT NULL`)
        }
      }
    },
    {
      version: 42,
      description: 'menu_item_prices — per-menu-item price tiers (mrp etc.); idempotent — client DBs may already carry the table from the prince-bar lineage',
      up: (db) => {
        db.run(`
          CREATE TABLE IF NOT EXISTS menu_item_prices (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            menu_item_id INTEGER NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
            tier TEXT NOT NULL,
            price REAL NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            UNIQUE(menu_item_id, tier)
          )
        `)
        db.run('CREATE INDEX IF NOT EXISTS idx_menu_item_prices_item ON menu_item_prices(menu_item_id)')
      }
    },
    {
      version: 43,
      description: 'reconcile order_items/bill_items.price_overridden — version stamps cannot be trusted across client lineages; re-check the actual columns',
      up: (db) => {
        if (!hasColumn(db, 'order_items', 'price_overridden')) {
          db.run('ALTER TABLE order_items ADD COLUMN price_overridden INTEGER NOT NULL DEFAULT 0')
        }
        if (!hasColumn(db, 'bill_items', 'price_overridden')) {
          db.run('ALTER TABLE bill_items ADD COLUMN price_overridden INTEGER NOT NULL DEFAULT 0')
        }
      }
    },
    {
      // Numbered 48, not 44: deployed client DBs (e.g. hotel-deepali) already sit
      // at schema_version 47 from a different lineage — anything <= their current
      // version is skipped by runMigrations and the feature silently never lands.
      version: 48,
      description: 'alt ledger — segregated billing register: ledger flag on tables/orders/bills, parallel bill prefix, visibility+prefix settings, seeded Cabin tables',
      up: (db) => {
        if (!hasColumn(db, 'tables', 'ledger')) {
          db.run('ALTER TABLE tables ADD COLUMN ledger INTEGER NOT NULL DEFAULT 0')
        }
        if (!hasColumn(db, 'orders', 'ledger')) {
          db.run('ALTER TABLE orders ADD COLUMN ledger INTEGER NOT NULL DEFAULT 0')
        }
        if (!hasColumn(db, 'bills', 'ledger')) {
          db.run('ALTER TABLE bills ADD COLUMN ledger INTEGER NOT NULL DEFAULT 0')
        }
        db.run('CREATE INDEX IF NOT EXISTS idx_bills_ledger ON bills(ledger)')
        db.run('CREATE INDEX IF NOT EXISTS idx_orders_ledger ON orders(ledger)')
        db.run(`CREATE TABLE IF NOT EXISTS bill_sequences (
          prefix TEXT PRIMARY KEY,
          next_number INTEGER NOT NULL DEFAULT 1,
          updated_at TEXT
        )`)
        db.run(`INSERT INTO bill_sequences (prefix, next_number, updated_at)
                SELECT 'C-', 1, datetime('now','localtime')
                WHERE NOT EXISTS (SELECT 1 FROM bill_sequences WHERE prefix = 'C-')`)
        db.run(`INSERT OR IGNORE INTO settings (key, value, updated_at)
                VALUES ('ledger_alt_visible', 'false', datetime('now','localtime'))`)
        db.run(`INSERT OR IGNORE INTO settings (key, value, updated_at)
                VALUES ('ledger_alt_prefix', 'C', datetime('now','localtime'))`)
        // Cabin floor — the four alt-ledger tables. Names chosen to look like
        // ordinary seating on the POS grid; WHERE NOT EXISTS keeps this
        // idempotent and safe if a client already has C-numbers.
        for (const n of ['C1', 'C2', 'C3', 'C4']) {
          db.run(`INSERT INTO tables (table_number, capacity, status, floor_name, ledger, created_at)
                  SELECT ?, 4, 'available', 'Cabin', 1, datetime('now','localtime')
                  WHERE NOT EXISTS (SELECT 1 FROM tables WHERE table_number = ?)`, [n, n])
        }
      }
    },
    {
      // stock_movements had ZERO indexes — every excise replay / pool lookup
      // / reversal scan was a full table scan and grew slower forever.
      version: 49,
      description: 'stock_movements indexes — per-item replay, date ordering, reversal joins',
      up: (db) => {
        db.run('CREATE INDEX IF NOT EXISTS idx_stock_mov_item ON stock_movements(inventory_item_id, created_at)')
        db.run('CREATE INDEX IF NOT EXISTS idx_stock_mov_related ON stock_movements(related_movement_id)')
        db.run('CREATE INDEX IF NOT EXISTS idx_stock_mov_reversal ON stock_movements(is_reversal)')
      }
    },
    {
      // Liquor sub-brand consolidation: a "brand" row (is_parent_brand=1) is
      // a display-only shell — no SCM, no stock, never purchased or consumed.
      // Sub-brand SKUs point at it via parent_item_id and stay fully normal
      // inventory rows. pour_priority orders drain order at bill time.
      version: 50,
      description: 'sub-brand shells — is_parent_brand/parent_item_id/pour_priority on inventory_items',
      up: (db) => {
        if (!hasColumn(db, 'inventory_items', 'is_parent_brand')) {
          db.run('ALTER TABLE inventory_items ADD COLUMN is_parent_brand INTEGER NOT NULL DEFAULT 0')
        }
        if (!hasColumn(db, 'inventory_items', 'parent_item_id')) {
          db.run('ALTER TABLE inventory_items ADD COLUMN parent_item_id INTEGER DEFAULT NULL')
        }
        if (!hasColumn(db, 'inventory_items', 'pour_priority')) {
          db.run('ALTER TABLE inventory_items ADD COLUMN pour_priority INTEGER DEFAULT NULL')
        }
        db.run('CREATE INDEX IF NOT EXISTS idx_inv_parent ON inventory_items(parent_item_id)')
      }
    },
    {
      // Inter-hotel stock transfer — an internal sale order: NTP-pool stock
      // moves to the owner's other hotel(s) at a user-chosen rate. Movements
      // are 'out' + reason='transfer_out' + reference_type='transfer' +
      // reference_id=transfer.id (see electron/ipc/transfers.js).
      version: 51,
      description: 'inter-hotel stock transfer — receivers, transfers, items',
      up: (db) => {
        db.run(`CREATE TABLE IF NOT EXISTS transfer_receivers (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          address TEXT DEFAULT '',
          phone TEXT DEFAULT '',
          active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        )`)
        db.run(`CREATE TABLE IF NOT EXISTS stock_transfers (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          transfer_no TEXT UNIQUE NOT NULL,
          receiver_id INTEGER NOT NULL REFERENCES transfer_receivers(id),
          transfer_date TEXT NOT NULL,
          payment_method TEXT NOT NULL DEFAULT 'cash',
          status TEXT NOT NULL DEFAULT 'confirmed'
            CHECK(status IN ('confirmed','cancelled')),
          total_qty REAL NOT NULL DEFAULT 0,
          total_amount REAL NOT NULL DEFAULT 0,
          notes TEXT DEFAULT '',
          created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
          cancelled_at TEXT
        )`)
        db.run(`CREATE TABLE IF NOT EXISTS stock_transfer_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          transfer_id INTEGER NOT NULL REFERENCES stock_transfers(id) ON DELETE CASCADE,
          inventory_item_id INTEGER NOT NULL REFERENCES inventory_items(id),
          qty REAL NOT NULL,
          rate REAL NOT NULL DEFAULT 0,
          amount REAL NOT NULL DEFAULT 0,
          scm_item_code TEXT DEFAULT ''
        )`)
        db.run('CREATE INDEX IF NOT EXISTS idx_sti_transfer ON stock_transfer_items(transfer_id)')
        db.run('CREATE INDEX IF NOT EXISTS idx_st_item ON stock_transfer_items(inventory_item_id)')
      }
    },
    {
      // Shift attribution — pour-time consumption (KOT/BOT send writes OUT
      // movements tagged reference_type='order') made order-age reporting a
      // real need: the EOD carried block separates orders started this shift
      // from ones carried in, keyed on the shift that was open at create.
      // Nullable — no backfill; pre-v52 orders fall back to created_at windows.
      version: 52,
      description: 'orders.opened_shift_id — shift attribution for carried-order reporting',
      up: (db) => {
        if (!hasColumn(db, 'orders', 'opened_shift_id')) {
          db.run('ALTER TABLE orders ADD COLUMN opened_shift_id INTEGER DEFAULT NULL')
        }
      }
    },
    {
      // Rate-override visibility on tickets: KOT lines had NO price columns at
      // all, bar lines had unit_price but no flag. Add the charged rate +
      // original/menu rate + override marker so kitchen/bar screens can show
      // the exact amount difference on hand-priced lines.
      version: 53,
      description: 'kot_items unit_price + rate-override cols; bar_order_items rate-override cols',
      up: (db) => {
        if (!hasColumn(db, 'kot_items', 'unit_price')) {
          db.run('ALTER TABLE kot_items ADD COLUMN unit_price REAL DEFAULT NULL')
        }
        if (!hasColumn(db, 'kot_items', 'original_price')) {
          db.run('ALTER TABLE kot_items ADD COLUMN original_price REAL DEFAULT NULL')
        }
        if (!hasColumn(db, 'kot_items', 'price_overridden')) {
          db.run('ALTER TABLE kot_items ADD COLUMN price_overridden INTEGER NOT NULL DEFAULT 0')
        }
        if (!hasColumn(db, 'bar_order_items', 'original_price')) {
          db.run('ALTER TABLE bar_order_items ADD COLUMN original_price REAL DEFAULT NULL')
        }
        if (!hasColumn(db, 'bar_order_items', 'price_overridden')) {
          db.run('ALTER TABLE bar_order_items ADD COLUMN price_overridden INTEGER NOT NULL DEFAULT 0')
        }
      }
    },
    {
      // Owner bill-void audit — who voided a settled bill, when, and why.
      // Stamped by billing:voidBill (PIN-gated); NULL for legacy voids.
      version: 54,
      description: 'bills voided_by + voided_at + void_reason audit cols',
      up: (db) => {
        if (!hasColumn(db, 'bills', 'voided_by')) {
          db.run('ALTER TABLE bills ADD COLUMN voided_by INTEGER DEFAULT NULL')
        }
        if (!hasColumn(db, 'bills', 'voided_at')) {
          db.run('ALTER TABLE bills ADD COLUMN voided_at TEXT DEFAULT NULL')
        }
        if (!hasColumn(db, 'bills', 'void_reason')) {
          db.run('ALTER TABLE bills ADD COLUMN void_reason TEXT DEFAULT NULL')
        }
      }
    },
    {
      // original_price was added to SCHEMA for fresh DBs but NEVER migrated —
      // client DBs created before that schema change have price_overridden
      // (added by v43/v53 reconcile) WITHOUT original_price. Every writer
      // guards on price_overridden then writes BOTH columns, so on those DBs
      // every order insert/update throws "no column named original_price".
      // Client-confirmed on order_items; bill_items has the same latent gap;
      // kot/bar are covered by v53 but re-checked harmlessly here.
      version: 55,
      description: 'reconcile original_price on order_items/bill_items (+kot/bar belt-and-suspenders) — col was schema-only, never migrated',
      up: (db) => {
        for (const t of ['order_items', 'bill_items', 'kot_items', 'bar_order_items']) {
          if (!hasColumn(db, t, 'original_price')) {
            db.run(`ALTER TABLE ${t} ADD COLUMN original_price REAL DEFAULT NULL`)
          }
          if (!hasColumn(db, t, 'price_overridden')) {
            db.run(`ALTER TABLE ${t} ADD COLUMN price_overridden INTEGER NOT NULL DEFAULT 0`)
          }
        }
      }
    },
    {
      // Data heal for the rateFlags null-poison: Number(null)===0 passed the
      // old isFinite check, so re-persisted lines carrying original_price:null
      // stored a literal 0 (visible as "₹0 → ₹180" strike-through). Restamp
      // from the live menu price — the same source rateFlags falls back to.
      // Only overridden rows with a resolvable menu item are touched; custom
      // lines and genuine 0-menu-priced items keep their value.
      version: 56,
      description: 'backfill original_price 0/NULL on overridden rows from menu_items.price — heals rateFlags null-poison',
      up: (db) => {
        for (const t of ['order_items', 'bill_items', 'kot_items', 'bar_order_items']) {
          if (!hasColumn(db, t, 'original_price') || !hasColumn(db, t, 'price_overridden')) continue
          db.run(`UPDATE ${t}
                  SET original_price = (SELECT price FROM menu_items WHERE id = ${t}.menu_item_id)
                  WHERE price_overridden = 1
                    AND (original_price IS NULL OR original_price = 0)
                    AND menu_item_id IS NOT NULL
                    AND (SELECT price FROM menu_items WHERE id = ${t}.menu_item_id) > 0`)
        }
      }
    },
    {
      // The purchase composer converts pack counts (cases / purchase_unit)
      // to stock units at entry time; keep the per-pack factor on the line
      // so the conversion is auditable and drafts round-trip it.
      version: 57,
      description: 'purchase_items.case_size — per-pack factor used at entry (bar case_size / kitchen conversion_qty)',
      up: (db) => {
        if (!hasColumn(db, 'purchase_items', 'case_size')) {
          db.run('ALTER TABLE purchase_items ADD COLUMN case_size REAL DEFAULT NULL')
        }
      }
    },
    {
      // Legacy peg rows linked straight to a sub-brand SKU; design (v50) is
      // peg→parent shell so pours fail over between sub-brands. Relink them —
      // v50's menuLinkError blocked edits on these rows until fixed.
      version: 59,
      description: 'menu_items: relink peg rows from sub-brand SKUs to their parent brand shell',
      up: (db) => {
        if (!hasColumn(db, 'inventory_items', 'parent_item_id')) return
        db.run(`UPDATE menu_items
          SET inventory_item_id = (SELECT ii.parent_item_id FROM inventory_items ii WHERE ii.id = menu_items.inventory_item_id)
          WHERE peg_size_ml IS NOT NULL
            AND inventory_item_id IN (SELECT id FROM inventory_items WHERE parent_item_id IS NOT NULL)`)
      }
    },
    {
      // Phase 0 hardening — optimistic-concurrency primitive. orders.revision
      // starts at 0 and is incremented by every order-mutation write; callers
      // of orders:replaceItems must supply the revision they last read.
      // commercial_idempotency_keys gains the stored result + request hash so
      // a retried mutation returns its original result instead of a bare
      // duplicate error. Both are additive; existing rows keep working.
      version: 60,
      description: 'orders.revision column + idempotency result/request_hash columns',
      up: (db) => {
        if (!hasColumn(db, 'orders', 'revision')) {
          db.run('ALTER TABLE orders ADD COLUMN revision INTEGER NOT NULL DEFAULT 0')
        }
        db.run(`CREATE TABLE IF NOT EXISTS commercial_idempotency_keys (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          key TEXT NOT NULL UNIQUE,
          type TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
          result TEXT,
          request_hash TEXT
        )`)
        if (!hasColumn(db, 'commercial_idempotency_keys', 'result')) {
          db.run('ALTER TABLE commercial_idempotency_keys ADD COLUMN result TEXT')
        }
        if (!hasColumn(db, 'commercial_idempotency_keys', 'request_hash')) {
          db.run('ALTER TABLE commercial_idempotency_keys ADD COLUMN request_hash TEXT')
        }
      }
    },
    {
      // Phase 0 hardening — hash legacy plaintext PINs in place. Every
      // verifier accepts both $2* bcrypt hashes and plaintext, so the
      // migration is safe to apply lazily per row and cannot lock anyone out:
      // a half-failed migration simply leaves plaintext rows that still work.
      version: 61,
      description: 'users.pin: bcrypt-hash plaintext PINs',
      up: (db) => {
        try {
          const bcrypt = require('bcryptjs')
          const stmt = db.prepare("SELECT id, pin FROM users WHERE pin IS NOT NULL AND pin <> '' AND pin NOT LIKE '$2%'")
          const rows = []
          while (stmt.step()) rows.push(stmt.getAsObject())
          stmt.free()
          for (const row of rows) {
            const hash = bcrypt.hashSync(String(row.pin), 10)
            db.prepare('UPDATE users SET pin=? WHERE id=?').run([hash, row.id])
          }
        } catch (e) {
          // bcryptjs unavailable or a bad row — leave pins as-is rather than
          // risk a lockout; verifiers still accept plaintext.
          console.log('DB: PIN hashing migration skipped:', e.message)
        }
      }
    },
    {
      // Mobile/LAN ask-for-bill flag. orders.bill_requested_at is set by
      // orders:requestBill and surfaced on table tiles (host + mobile) so
      // the cashier sees a table wants its bill. Cleared when the order is
      // billed/cancelled — the flag is advisory state, never money.
      version: 62,
      description: 'orders.bill_requested_at flag for waiter bill requests',
      up: (db) => {
        if (!hasColumn(db, 'orders', 'bill_requested_at')) {
          db.run('ALTER TABLE orders ADD COLUMN bill_requested_at TEXT')
        }
      }
    },
    {
      version: 63,
      description: "users.role CHECK gains 'waiter' (in-place DDL patch — rebuild would null orders.user_id via ON DELETE SET NULL)",
      up: (db) => {
        const st = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'");
        st.step();
        const ddl = String(st.getAsObject().sql || '');
        st.free();
        if (/'waiter'/.test(ddl)) return; // already patched
        const m = ddl.match(/role\s+IN\s*\(([^)]*)\)/i);
        if (!m) return; // no role CHECK on this DB — inserts are unconstrained anyway
        if (!/owner/i.test(m[1])) throw new Error('unrecognized users.role CHECK: ' + m[0]);
        const patched = ddl.replace(m[0], m[0].replace(/\)\s*$/, ",'waiter')"));
        // writable_schema edits sqlite_master in place — zero row movement, so
        // referencing FKs (orders.user_id, order_items, shifts, …) stay intact.
        db.run('PRAGMA writable_schema=ON');
        const u = db.prepare("UPDATE sqlite_master SET sql=? WHERE type='table' AND name='users'");
        u.run([patched]);
        u.free();
        db.run('PRAGMA writable_schema=OFF');
        // Bump the schema cookie so this live connection reparses the DDL —
        // otherwise the old CHECK rejects 'waiter' until next launch.
        // Non-fatal: next app start reparses regardless.
        try {
          const sv = db.prepare('PRAGMA schema_version');
          sv.step();
          const v = Number(sv.getAsObject().schema_version) || 0;
          sv.free();
          db.run(`PRAGMA schema_version=${v + 1}`);
        } catch (_) {}
      }
    },
    {
      version: 64,
      description: 'lan_devices — registry of phones/PCs that log in over LAN; revoke kills the session',
      up: (db) => {
        db.run(`CREATE TABLE IF NOT EXISTS lan_devices (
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
        )`)
      }
    },
    {
      version: 65,
      description: "tables.status CHECK gains 'inactive' (in-place DDL patch — rebuild would null orders/kot_tickets.table_id via ON DELETE SET NULL)",
      up: (db) => {
        const st = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='tables'");
        st.step();
        const ddl = String(st.getAsObject().sql || '');
        st.free();
        if (/'inactive'/.test(ddl)) return; // already patched
        const m = ddl.match(/status\s+IN\s*\(([^)]*)\)/i);
        if (!m) return; // no status CHECK on this DB — unconstrained anyway
        if (!/available/i.test(m[1])) throw new Error('unrecognized tables.status CHECK: ' + m[0]);
        const patched = ddl.replace(m[0], m[0].replace(/\)\s*$/, ",'inactive')"));
        // writable_schema edits sqlite_master in place — zero row movement, so
        // referencing FKs (orders.table_id, kot_tickets, bar_tickets, …) stay intact.
        db.run('PRAGMA writable_schema=ON');
        const u = db.prepare("UPDATE sqlite_master SET sql=? WHERE type='table' AND name='tables'");
        u.run([patched]);
        u.free();
        db.run('PRAGMA writable_schema=OFF');
        // Reparse cookie so this live connection sees the new CHECK now.
        try {
          const sv = db.prepare('PRAGMA schema_version');
          sv.step();
          const v = Number(sv.getAsObject().schema_version) || 0;
          sv.free();
          db.run(`PRAGMA schema_version=${v + 1}`);
        } catch (_) {}
      }
    },
    {
      version: 66,
      description: 'inventory_items.store_par — godown par level for the purchase-list report (counter_par covers the counter side; godown had no par)',
      up: (db) => {
        try { db.run('ALTER TABLE inventory_items ADD COLUMN store_par REAL DEFAULT NULL'); } catch (_) { /* already exists */ }
      }
    },
    {
      version: 67,
      description: 'staff list + expense_templates + expense groupings (staff-wise / kitchen-wise / regular-expense reports on the Expenses screen)',
      up: (db) => {
        // Owner-managed people list — NOT login users. user_id stays NULL
        // until a waiter-app login needs to map onto the same person.
        db.run(`CREATE TABLE IF NOT EXISTS staff (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          role_label TEXT DEFAULT '',
          phone TEXT DEFAULT '',
          joined_on TEXT DEFAULT '',
          monthly_salary REAL DEFAULT 0,
          is_active INTEGER NOT NULL DEFAULT 1,
          user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
          updated_at TEXT
        )`);
        // "Regular" expenses checklist — rent, electricity, salaries. One-tap
        // post creates a linked expense; posted state derived per period.
        db.run(`CREATE TABLE IF NOT EXISTS expense_templates (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          category_id INTEGER REFERENCES expense_categories(id) ON DELETE SET NULL,
          staff_id INTEGER REFERENCES staff(id) ON DELETE SET NULL,
          payee TEXT DEFAULT '',
          amount REAL DEFAULT 0,
          recur TEXT NOT NULL DEFAULT 'monthly' CHECK(recur IN ('monthly','weekly','daily')),
          day_of_month INTEGER DEFAULT 1,
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        )`);
        try { db.run("ALTER TABLE expense_categories ADD COLUMN grp TEXT DEFAULT 'admin'"); } catch (_) { /* already exists */ }
        try { db.run('ALTER TABLE expenses ADD COLUMN staff_id INTEGER REFERENCES staff(id)'); } catch (_) { /* already exists */ }
        try { db.run('ALTER TABLE expenses ADD COLUMN template_id INTEGER DEFAULT NULL'); } catch (_) { /* already exists */ }
        // Seed grp on the shipped category names (idempotent — unknown/new
        // categories stay 'admin').
        const grpSeeds = [
          ['staff', ['Staff Salary', 'Staff Advance']],
          ['kitchen', ['Gas / Fuel', 'Kitchen Supplies', 'Crockery & Consumables']],
          ['premises', ['Rent', 'Electricity', 'Water', 'Repairs & Maintenance', 'Cleaning & Housekeeping']],
          ['finance', ['Owner Withdrawal', 'Owner Transfer', 'Bank Charges', 'Petty Cash']],
        ];
        for (const [g, names] of grpSeeds) {
          for (const n of names) {
            const st = db.prepare('UPDATE expense_categories SET grp = ? WHERE name = ?');
            st.bind([g, n]); st.step(); st.free();
          }
        }
      }
    },
    {
      // EOD payment-method corrections — who changed a bill's method, when,
      // and why. bills.payment_method + payments.method move together inside
      // billing:updatePaymentMethod; this table is the audit trail.
      version: 68,
      description: 'payment_corrections audit table (EOD editable payment method)',
      up: (db) => {
        db.run(`CREATE TABLE IF NOT EXISTS payment_corrections (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          bill_id INTEGER NOT NULL,
          old_method TEXT NOT NULL,
          new_method TEXT NOT NULL,
          amount REAL,
          corrected_by INTEGER,
          reason TEXT DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        )`);
      }
    },
    {
      // Two pay modes: monthly salary (day-wise accrual, pro-rated from
      // joined_on) or daily wage (rate × days worked). Day-worked marks live
      // in staff_attendance — owner taps ✓ at end of day; UNIQUE(staff_id,
      // date) keeps toggles idempotent.
      version: 69,
      description: 'staff pay_type + daily_rate + staff_attendance day marks',
      up: (db) => {
        db.run("ALTER TABLE staff ADD COLUMN pay_type TEXT DEFAULT 'monthly'");
        db.run('ALTER TABLE staff ADD COLUMN daily_rate REAL DEFAULT 0');
        db.run(`CREATE TABLE IF NOT EXISTS staff_attendance (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          staff_id INTEGER NOT NULL,
          att_date TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
          UNIQUE(staff_id, att_date)
        )`);
      }
    },
    {
      // Godown→Purchases connect: pin each liquor SKU to its usual vendor.
      // The godown list pre-groups orders by this supplier; unassigned rows
      // fall back to last-purchase supplier (purchases:lastRates), and the
      // "Send to Purchases" flow saves the operator's pick back here so the
      // mapping learns itself over time.
      version: 70,
      description: 'inventory_items.preferred_supplier_id — pinned vendor for godown purchase ordering',
      up: (db) => {
        if (!hasColumn(db, 'inventory_items', 'preferred_supplier_id')) {
          db.run('ALTER TABLE inventory_items ADD COLUMN preferred_supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL')
        }
      }
    },
    {
      // Waiter item notes ("less spicy") lived on order_items only — KOT/BOT
      // printouts never saw them. Ticket item rows carry the note snapshot
      // now so the kitchen/bar printout can show it under each line.
      version: 71,
      description: 'kot_items + bar_order_items notes column for ticket printing',
      up: (db) => {
        if (!hasColumn(db, 'kot_items', 'notes')) {
          db.run("ALTER TABLE kot_items ADD COLUMN notes TEXT NOT NULL DEFAULT ''")
        }
        if (!hasColumn(db, 'bar_order_items', 'notes')) {
          db.run("ALTER TABLE bar_order_items ADD COLUMN notes TEXT NOT NULL DEFAULT ''")
        }
      }
    },
    {
      // Expense bill photos/PDFs lived only under <clientDir>/expense-bills/
      // — a DB-only backup/restore silently loses them. The blob copy makes
      // the .db self-contained; the disk file stays as a fast-path cache.
      version: 72,
      description: 'expenses.attachment_blob + attachment_name — bill photos embedded in DB',
      up: (db) => {
        if (!hasColumn(db, 'expenses', 'attachment_blob')) {
          db.run('ALTER TABLE expenses ADD COLUMN attachment_blob BLOB')
        }
        if (!hasColumn(db, 'expenses', 'attachment_name')) {
          db.run('ALTER TABLE expenses ADD COLUMN attachment_name TEXT')
        }
      }
    },
    {
      // Durable cloud-backup outbox. The in-memory cloud-agent buffer is
      // volatile (500-msg cap, lost on exit) — backups need a persistent queue
      // that survives restarts, resumes partial uploads and never silently
      // drops an unverified snapshot.
      version: 73,
      description: 'cloud_uploads — durable resumable backup upload outbox',
      up: (db) => {
        db.run(`CREATE TABLE IF NOT EXISTS cloud_uploads (
          upload_id        TEXT PRIMARY KEY,
          kind             TEXT NOT NULL DEFAULT 'shift_close',
          shift_id         INTEGER,
          period_id        INTEGER,
          business_date    TEXT,
          local_path       TEXT NOT NULL,
          file_name        TEXT NOT NULL,
          file_size        INTEGER,
          sha256           TEXT,
          state            TEXT NOT NULL DEFAULT 'pending',
          session_id       TEXT,
          chunk_size       INTEGER NOT NULL DEFAULT 524288,
          bytes_sent       INTEGER NOT NULL DEFAULT 0,
          attempts         INTEGER NOT NULL DEFAULT 0,
          next_retry_at    TEXT,
          server_archive_id TEXT,
          verified_at      TEXT,
          last_error       TEXT,
          error_category   TEXT,
          encrypted        INTEGER NOT NULL DEFAULT 0,
          created_at       TEXT NOT NULL,
          updated_at       TEXT NOT NULL,
          completed_at     TEXT
        )`)
        // sha256 dedupe: identical snapshot bytes are never re-queued
        db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_cloud_uploads_sha ON cloud_uploads(sha256) WHERE sha256 IS NOT NULL')
        db.run('CREATE INDEX IF NOT EXISTS idx_cloud_uploads_state ON cloud_uploads(state, next_retry_at)')
        db.run('CREATE INDEX IF NOT EXISTS idx_cloud_uploads_created ON cloud_uploads(created_at)')
      }
    },
    {
      // Non-destructive 15-day reconciliation. reporting_periods is a
      // LOGICAL boundary — nothing is deleted; rows written after a
      // cutover carry the new period_id (forward-only stamp, no backfill).
      // price_change_audit makes the MRP+₹10 tier reset reversible via a
      // table-only rollback (never a DB restore).
      version: 74,
      description: 'reporting_periods + reconciliation_runs + price_change_audit + period_id stamps',
      up: (db) => {
        db.run(`CREATE TABLE IF NOT EXISTS reporting_periods (
          period_id     INTEGER PRIMARY KEY AUTOINCREMENT,
          started_at    TEXT NOT NULL,
          ended_at      TEXT,
          state         TEXT NOT NULL DEFAULT 'open', -- open | closed
          recon_run_id  INTEGER,
          created_at    TEXT NOT NULL
        )`)
        db.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_reporting_periods_open
                ON reporting_periods(state) WHERE state='open'`)
        db.run(`CREATE TABLE IF NOT EXISTS reconciliation_runs (
          run_id           INTEGER PRIMARY KEY AUTOINCREMENT,
          state            TEXT NOT NULL DEFAULT 'pending_archive',
          -- pending_archive | preview_ready | applied | completed | rolled_back | failed
          period_id_from   INTEGER,
          period_id_to     INTEGER,
          archive_upload_id TEXT,      -- cloud_uploads row that gated this run
          archive_state    TEXT,
          preview_json     TEXT,
          changes_applied  INTEGER DEFAULT 0,
          actor            TEXT,
          error            TEXT,
          started_at       TEXT NOT NULL,
          completed_at     TEXT,
          idem_key         TEXT UNIQUE -- period-bound idempotency
        )`)
        db.run(`CREATE TABLE IF NOT EXISTS price_change_audit (
          audit_id      INTEGER PRIMARY KEY AUTOINCREMENT,
          recon_id      INTEGER NOT NULL,
          menu_item_id  INTEGER NOT NULL,
          tier          TEXT NOT NULL,
          old_price     REAL NOT NULL,
          new_price     REAL NOT NULL,
          applied_at    TEXT,
          rolled_back   INTEGER NOT NULL DEFAULT 0,
          UNIQUE (recon_id, menu_item_id, tier)
        )`)
        // Forward-only period stamps — reports may use them; old rows
        // keep period_id NULL and resolve to their timestamp's period.
        for (const t of ['bills', 'payments', 'expenses']) {
          if (!hasColumn(db, t, 'period_id')) {
            db.run(`ALTER TABLE ${t} ADD COLUMN period_id INTEGER`)
          }
        }
      }
    },

    {
      // Ordered vs received — quantity is what was ORDERED at PO time;
      // received qty edits before confirm keep this original so the
      // receive screen can show Ordered | Received | Δ. Existing rows
      // backfill from quantity (they were ordered = received).
      version: 75,
      description: 'purchase_items.ordered_qty — ordered vs received trail',
      up: (db) => {
        if (!hasColumn(db, 'purchase_items', 'ordered_qty')) {
          db.run(`ALTER TABLE purchase_items ADD COLUMN ordered_qty REAL`)
          db.run(`UPDATE purchase_items SET ordered_qty = quantity WHERE ordered_qty IS NULL`)
        }
      }
    },
    {
      // VAT MRP basis must price each sale at the MRP in force on the
      // bill date, not today's MRP — no price history existed before this.
      // inventory:update/appends a row whenever mrp changes; VAT resolves
      // the last mrp with recorded_at <= bill.paid_at and falls back to the
      // live column. The baseline insert backdates current MRPs so
      // pre-existing sales keep working (uniform-MRP history approximation).
      // Numbered 79: live client DBs are stamped 76-78 from a different
      // lineage — anything <=78 is skipped by runMigrations and never lands.
      version: 79,
      description: 'mrp_history — MRP effective-date trail for VAT as-of-date basis',
      up: (db) => {
        db.run(`CREATE TABLE IF NOT EXISTS mrp_history (
          id                 INTEGER PRIMARY KEY AUTOINCREMENT,
          inventory_item_id  INTEGER NOT NULL REFERENCES inventory_items(id),
          mrp                REAL,
          recorded_at        TEXT NOT NULL DEFAULT (datetime('now','localtime')),
          source             TEXT
        )`)
        db.run(`CREATE INDEX IF NOT EXISTS idx_mrp_history_item_time
                ON mrp_history(inventory_item_id, recorded_at)`)
        try {
          db.run(`INSERT INTO mrp_history (inventory_item_id, mrp, recorded_at, source)
                  SELECT id, mrp, '2000-01-01 00:00:00', 'baseline'
                  FROM inventory_items WHERE mrp IS NOT NULL AND is_liquor = 1`)
        } catch (_) { /* is_liquor column absent on very old schemas */ }
      }
    },
    {
      // v85 — Bank/UPI payment details + paid_date on expenses. Bank was a
      // bare method label; owner needs account/IFSC/UPI/UTR recorded when
      // money leaves by transfer, plus the actual pay date (expense_date is
      // the incurred date, not when the money moved). Numbered 85: client-
      // upgrade lineage owns 80-84 — anything lower could be skipped there.
      version: 85,
      description: 'expenses + bank_account/ifsc/upi_id/txn_ref/paid_date — transfer details & actual pay date',
      up: (db) => {
        for (const [col, def] of [
          ['bank_account', 'TEXT DEFAULT NULL'],
          ['ifsc', 'TEXT DEFAULT NULL'],
          ['upi_id', 'TEXT DEFAULT NULL'],
          ['txn_ref', 'TEXT DEFAULT NULL'],
          ['paid_date', 'TEXT DEFAULT NULL'],
        ]) {
          if (!hasColumn(db, 'expenses', col)) {
            db.run(`ALTER TABLE expenses ADD COLUMN ${col} ${def}`)
          }
        }
        // Backfill: rows already marked paid get their last-write date as the
        // pay date — closest proxy available for legacy entries.
        db.run(`UPDATE expenses SET paid_date = date(updated_at)
                WHERE status = 'paid' AND paid_date IS NULL AND updated_at IS NOT NULL`)
      }
    },
    {
      // v91 deliberately — audit_events must land on every divergent lineage
      // (some live clients carry their own 78-85 stamps; a lower number
      // would be skipped there). Idempotent table + index only.
      version: 91,
      description: 'audit_events — append-only log of gated destructive actions for the owner activity feed',
      up: (db) => {
        db.run(`CREATE TABLE IF NOT EXISTS audit_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
          actor_id INTEGER,
          actor_name TEXT,
          action TEXT NOT NULL,
          entity_type TEXT,
          entity_id INTEGER,
          entity_label TEXT,
          detail TEXT,
          amount REAL
        )`)
        try { db.run('CREATE INDEX IF NOT EXISTS idx_audit_events_created ON audit_events(created_at)') } catch (e) {}
      }
    },
    {
      version: 92,
      description: 'suppliers.phone/email + purchase_items.ordered_qty — columns the code always wrote but schema never created',
      up: (db) => {
        // supplier CRUD (purchases:addSupplier/updateSupplier) wrote
        // phone+email from day one; they only existed on seed lineage DBs.
        if (!hasColumn(db, 'suppliers', 'phone')) {
          db.run("ALTER TABLE suppliers ADD COLUMN phone TEXT DEFAULT ''")
        }
        if (!hasColumn(db, 'suppliers', 'email')) {
          db.run("ALTER TABLE suppliers ADD COLUMN email TEXT DEFAULT ''")
        }
        // ordered vs received qty — StockPullModal godown POs send this; the
        // guarded insert fell through to the no-column branch and dropped it.
        if (!hasColumn(db, 'purchase_items', 'ordered_qty')) {
          db.run('ALTER TABLE purchase_items ADD COLUMN ordered_qty REAL DEFAULT NULL')
        }
      }
    },
    ...phase10Migrations,  // LAST — v90+ must apply after all existing lineage stamps
    {
      version: 93,
      description: 'Add served_by field to orders for waiter tracking',
      up: (db) => {
        if (!hasColumn(db, 'orders', 'served_by')) {
          db.run('ALTER TABLE orders ADD COLUMN served_by INTEGER REFERENCES users(id) ON DELETE SET NULL');
        }
        db.run('CREATE INDEX IF NOT EXISTS idx_orders_served_by ON orders(served_by)');
      }
    },
    {
      version: 94,
      description: 'Add current_waiter_id field to tables for table-wise waiter assignment',
      up: (db) => {
        if (!hasColumn(db, 'tables', 'current_waiter_id')) {
          db.run('ALTER TABLE tables ADD COLUMN current_waiter_id INTEGER REFERENCES users(id) ON DELETE SET NULL');
        }
        db.run('CREATE INDEX IF NOT EXISTS idx_tables_current_waiter ON tables(current_waiter_id)');
      }
    },
    {
      version: 95,
      description: 'Create waiter_tasks table for task assignment',
      up: (db) => {
        db.run(`
          CREATE TABLE IF NOT EXISTS waiter_tasks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            waiter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            table_id INTEGER REFERENCES tables(id) ON DELETE SET NULL,
            task_type TEXT NOT NULL CHECK(task_type IN ('serve','take_order','clear_table','deliver_food','deliver_drinks','other')),
            description TEXT DEFAULT '',
            status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','in_progress','completed','cancelled')),
            assigned_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
            assigned_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            completed_at TEXT,
            notes TEXT DEFAULT ''
          )
        `);
        db.run('CREATE INDEX IF NOT EXISTS idx_waiter_tasks_waiter ON waiter_tasks(waiter_id)');
        db.run('CREATE INDEX IF NOT EXISTS idx_waiter_tasks_status ON waiter_tasks(status)');
        db.run('CREATE INDEX IF NOT EXISTS idx_waiter_tasks_table ON waiter_tasks(table_id)');
        try { db.run('CREATE INDEX IF NOT EXISTS idx_waiter_tasks_assigned ON waiter_tasks(assigned_at)') } catch (_) {}
      }
    },
    {
      version: 96,
      description: 'Unique staff.user_id so waiter salary join cannot double sales',
      up: (db) => {
        if (!hasColumn(db, 'staff', 'user_id')) return;
        // Keep the oldest staff row per linked user; clear duplicates.
        try {
          db.run(`
            UPDATE staff SET user_id = NULL
            WHERE user_id IS NOT NULL
              AND id NOT IN (
                SELECT MIN(id) FROM staff WHERE user_id IS NOT NULL GROUP BY user_id
              )
          `);
        } catch (_) { /* ignore */ }
        try {
          db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_user_id_unique ON staff(user_id) WHERE user_id IS NOT NULL');
        } catch (_) { /* older SQLite without partial unique — best-effort */ }
      }
    },
    // v97 — register quick-TP receipts record the transport-pass number on the
    // movement itself; the excise replay COALESCEs it against purchases.tp_number.
    // Numbered 97: sarovar's own lineage owns v93–v96 (waiter/staff features).
    {
      version: 97,
      description: 'stock_movements.tp_number + tp_date for register quick-TP receipts',
      up: (db) => {
        if (!hasColumn(db, 'stock_movements', 'tp_number')) {
          db.run("ALTER TABLE stock_movements ADD COLUMN tp_number TEXT DEFAULT ''")
        }
        if (!hasColumn(db, 'stock_movements', 'tp_date')) {
          db.run("ALTER TABLE stock_movements ADD COLUMN tp_date TEXT DEFAULT ''")
        }
      }
    },
    // v98 — kitchen money-flow: a kitchen purchase can book its expense row
    // (expenses.purchase_id, traceable + never double-counted); split kitchen
    // provision categories for meat/veg/grocery/dairy; and one-time data
    // cleanup for the chandrapur seed lineage — junk self-referencing recipes
    // (packaged good "consumes 250ml of itself") and bar bottle_size_ml junk
    // stamped on piece-tracked kitchen items.
    {
      version: 98,
      description: 'expenses.purchase_id + kitchen expense categories + recipe/bottle-size cleanup',
      up: (db) => {
        if (hasColumn(db, 'expenses', 'id') && !hasColumn(db, 'expenses', 'purchase_id')) {
          db.run('ALTER TABLE expenses ADD COLUMN purchase_id INTEGER REFERENCES purchases(id) ON DELETE SET NULL')
        }
        if (hasColumn(db, 'expense_categories', 'name')) {
          const cats = [
            ['Kitchen Provisions', 1], ['Meat & Fish', 2],
            ['Vegetables & Fruits', 3], ['Grocery & Dry Goods', 4], ['Dairy & Eggs', 5],
          ]
          for (const [name, off] of cats) {
            db.run(
              `INSERT INTO expense_categories (name, grp, sort_order)
               SELECT ?, 'kitchen', (SELECT COALESCE(MAX(sort_order),0)+? FROM expense_categories)
               WHERE NOT EXISTS (SELECT 1 FROM expense_categories WHERE lower(name) = lower(?))`,
              [name, off, name]
            )
          }
        }
        // Self-recipes: a recipe whose ONLY ingredient links back to the menu
        // item's own inventory row is a broken seed artifact — the direct
        // inventory_item_id link already deducts 1 piece per sale. Ids are
        // captured into a temp table first so the header delete can't be
        // re-evaluated against an emptied ingredient set.
        try {
          db.run(`
            CREATE TEMP TABLE _selfref_recipes AS
            SELECT r.id FROM recipes r
            JOIN menu_items m ON m.id = r.menu_item_id AND m.inventory_item_id IS NOT NULL
            WHERE NOT EXISTS (
              SELECT 1 FROM recipe_ingredients ri
              WHERE ri.recipe_id = r.id AND COALESCE(ri.inventory_item_id, -1) <> m.inventory_item_id
            )
          `)
          db.run('DELETE FROM recipe_ingredients WHERE recipe_id IN (SELECT id FROM _selfref_recipes)')
          db.run('DELETE FROM recipes WHERE id IN (SELECT id FROM _selfref_recipes)')
          db.run('DROP TABLE _selfref_recipes')
        } catch (_) { /* recipes tables absent on minimal schemas */ }
        // bottle_size_ml is a bar concept — junk 750ml stamps on piece-tracked
        // kitchen items made the opening-stock grid show "750ml" badges.
        try {
          db.run('UPDATE inventory_items SET bottle_size_ml = NULL WHERE COALESCE(is_liquor,0) = 0')
        } catch (_) {}
      }
    },
    {
      // Cash-book denominations: the settle card counts the drawer note by
      // note (500x943 ...); storing the breakdown with the close keeps the
      // Daily Cash Book export honest instead of a single counted figure.
      version: 99,
      description: 'shifts.cash_denoms - JSON note-wise drawer count at settle (Daily Cash Book)',
      up: (db) => {
        if (!hasColumn(db, 'shifts', 'cash_denoms')) {
          db.run('ALTER TABLE shifts ADD COLUMN cash_denoms TEXT')
        }
      }
    },
    {
      // Money-out unification: supplier payee details (bank a/c, IFSC, UPI)
      // live on the supplier master so pay modals can prefill; purchases get
      // paid_date/payment_method stamps for the last settled payment; and the
      // 'Supplier Payment' expense category (grp finance) is the bucket every
      // purchase payment's money-out row lands in. Must stay LAST in the
      // migrations array — the runner applies in array order.
      version: 100,
      description: 'supplier bank/UPI cols + purchases paid_date/method + Supplier Payment category',
      up: (db) => {
        for (const col of ['bank_account', 'ifsc', 'upi_id']) {
          if (hasColumn(db, 'suppliers', 'id') && !hasColumn(db, 'suppliers', col)) {
            db.run(`ALTER TABLE suppliers ADD COLUMN ${col} TEXT DEFAULT ''`)
          }
        }
        if (hasColumn(db, 'purchases', 'id')) {
          if (!hasColumn(db, 'purchases', 'paid_date')) {
            db.run('ALTER TABLE purchases ADD COLUMN paid_date TEXT')
          }
          if (!hasColumn(db, 'purchases', 'payment_method')) {
            db.run('ALTER TABLE purchases ADD COLUMN payment_method TEXT')
          }
        }
        if (hasColumn(db, 'expense_categories', 'name')) {
          db.run(
            `INSERT INTO expense_categories (name, grp, sort_order)
             SELECT 'Supplier Payment', 'finance', (SELECT COALESCE(MAX(sort_order),0)+1 FROM expense_categories)
             WHERE NOT EXISTS (SELECT 1 FROM expense_categories WHERE lower(name) = 'supplier payment')`
          )
        }
      }
    },
    {
      // Counter display order — the client's hand-arranged brand sequence
      // (recipe-sheet order). Lower sorts first; NULL/0 rows fall back to
      // name order. Consumed by every brand list: POS grid, Bar Stock,
      // TP/NTP stock, Daily Register. Must stay LAST — runner applies in
      // array order.
      version: 101,
      description: 'inventory_items.counter_sort - counter display order for brand lists',
      up: (db) => {
        if (!hasColumn(db, 'inventory_items', 'counter_sort')) {
          db.run('ALTER TABLE inventory_items ADD COLUMN counter_sort INTEGER DEFAULT NULL')
        }
      }
    },
    {
      // GODOWN order — the store-side brand sequence (from the client's
      // godown register). Separate from counter_sort: same column, different
      // order. Consumed by StockPullModal godown lists; NULL/0 falls to name.
      version: 102,
      description: 'inventory_items.store_sort - godown/store display order for stock lists',
      up: (db) => {
        if (!hasColumn(db, 'inventory_items', 'store_sort')) {
          db.run('ALTER TABLE inventory_items ADD COLUMN store_sort INTEGER DEFAULT NULL')
        }
        db.run('CREATE INDEX IF NOT EXISTS idx_inventory_store_sort ON inventory_items(store_sort)')
      }
    },
    {
      // SALES RETURN — credit-note style returns against settled bills.
      // The bill row stays immutable (grand_total never mutates); returns are
      // their own document (RTN-####) whose items carry what came back.
      // bill_items.returned_quantity caps cumulative returns per line.
      // Must stay LAST — runner applies in array order.
      version: 103,
      description: 'sales_returns + sales_return_items + bill_items.returned_quantity',
      up: (db) => {
        db.run(`
          CREATE TABLE IF NOT EXISTS sales_returns (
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
          )
        `);
        db.run(`
          CREATE TABLE IF NOT EXISTS sales_return_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            return_id INTEGER NOT NULL REFERENCES sales_returns(id),
            bill_item_id INTEGER NOT NULL,
            menu_item_id INTEGER,
            inventory_item_id INTEGER,
            item_name TEXT,
            quantity REAL NOT NULL,
            unit_price REAL NOT NULL,
            line_total REAL NOT NULL
          )
        `);
        db.run('CREATE INDEX IF NOT EXISTS idx_sr_bill ON sales_returns(bill_id)');
        db.run('CREATE INDEX IF NOT EXISTS idx_sri_return ON sales_return_items(return_id)');
        db.run('CREATE INDEX IF NOT EXISTS idx_sri_billitem ON sales_return_items(bill_item_id)');
        db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_sr_idem ON sales_returns(idempotency_key) WHERE idempotency_key IS NOT NULL');
        if (!hasColumn(db, 'bill_items', 'returned_quantity')) {
          db.run('ALTER TABLE bill_items ADD COLUMN returned_quantity REAL DEFAULT 0')
        }
      }
    },
    // v104 — ticket-station routing ON THE CATEGORY. print_kot/print_bar are
    // independent checkboxes: both = item fires KOT and BOT, neither = billed
    // only (no station ticket). Old routing keyed off menu_items.is_liquor,
    // which sent bar-typed non-liquor categories (Beverages, Cigarettes,
    // General) to the kitchen on desktop — seeding from item_type fixes that
    // while preserving every existing category's intent.
    {
      version: 104,
      description: 'categories.print_kot/print_bar — KOT/BOT routing checkboxes per category',
      up: (db) => {
        if (!hasColumn(db, 'categories', 'print_kot')) {
          db.run('ALTER TABLE categories ADD COLUMN print_kot INTEGER NOT NULL DEFAULT 0')
        }
        if (!hasColumn(db, 'categories', 'print_bar')) {
          db.run('ALTER TABLE categories ADD COLUMN print_bar INTEGER NOT NULL DEFAULT 0')
        }
        db.run("UPDATE categories SET print_kot=1 WHERE item_type='kitchen' AND print_kot=0")
        db.run("UPDATE categories SET print_bar=1 WHERE item_type='bar' AND print_bar=0")
      }
    },
    {
      // v105 — reconciliation for v85 (expenses bank/UPI/txn_ref/paid_date).
      // Version stamps can't be trusted across client lineages: a DB stamped
      // >=85 by another branch never ran our v85, so expenses lacks the
      // columns and expenses:getSummary dies with 'no such column:
      // e.paid_date'. Re-check actual columns and heal — same pattern as
      // the v46 price_overridden reconciliation. Idempotent no-op where v85
      // really applied.
      version: 105,
      description: 'expenses v85 column reconciliation — heal stamped-but-unapplied DBs (paid_date et al)',
      up: (db) => {
        if (hasColumn(db, 'expenses', 'id')) {
          for (const [col, def] of [
            ['bank_account', 'TEXT DEFAULT NULL'],
            ['ifsc', 'TEXT DEFAULT NULL'],
            ['upi_id', 'TEXT DEFAULT NULL'],
            ['txn_ref', 'TEXT DEFAULT NULL'],
            ['paid_date', 'TEXT DEFAULT NULL'],
          ]) {
            if (!hasColumn(db, 'expenses', col)) {
              db.run(`ALTER TABLE expenses ADD COLUMN ${col} ${def}`)
            }
          }
          db.run(`UPDATE expenses SET paid_date = date(updated_at)
                  WHERE status = 'paid' AND paid_date IS NULL AND updated_at IS NOT NULL`)
        }
      }
    },
    {
      // v106 — bill lineage + v2-status drift heal.
      // 1) bills.replaces_bill_id: when a bill is generated on an order that
      //    still has voided bills, the newest voided one is stamped here so
      //    receipts/history show "replaces BILL-XXXX (voided)". The voided
      //    number is never reused — lineage, not resurrection.
      // 2) billing:voidBill's reopen path used a raw orders UPDATE that never
      //    touched order_v2_status — live DBs can hold rows where
      //    orders.status='open' but v2 still says 'cancelled' (v2 readers see
      //    a dead order). Repair every drifted row.
      version: 106,
      description: 'bills.replaces_bill_id + order_v2_status reopen-drift heal',
      up: (db) => {
        if (!hasColumn(db, 'bills', 'replaces_bill_id')) {
          db.run('ALTER TABLE bills ADD COLUMN replaces_bill_id INTEGER')
        }
        try {
          db.run(`UPDATE order_v2_status
                  SET status='open', updated_at=datetime('now','localtime')
                  WHERE status='cancelled'
                    AND order_id IN (SELECT id FROM orders WHERE status='open')`)
        } catch (_) { /* pre-v39 schema — no order_v2_status table */ }
      }
    },
// v105 ΓÇö data-integrity repair (Sarovar audit, Nov-16 backup):
    //   1. payments/sales_returns never stamped period_id ΓåÆ shift + period
    //      cash math was blind (every row NULL).
    //   2. order_items is DELETE+rebuilt on bill/edit, so movement links to
    //      old ids dangle; detach what can't be re-pointed.
    //   3. Phantom blank Γé╣0 bill_items (both FKs NULL) ΓÇö delete.
    // Column-first so pre-period schemas stay runnable. Idempotent.
    {
      version: 107,
      description: 'period_id backfill + movement-link orphan cleanup + phantom bill_items',
      up: (db) => {
        const tExists = (t) => {
          const s = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
          s.bind([t])
          const ok = s.step()
          s.free()
          return ok
        }
        const all = (sql, params = []) => {
          const s = db.prepare(sql)
          s.bind(params)
          const rows = []
          while (s.step()) rows.push(s.getAsObject())
          s.free()
          return rows
        }

        // ---- columns (older schemas may predate them) --------------------
        if (tExists('payments') && !hasColumn(db, 'payments', 'period_id')) {
          db.run('ALTER TABLE payments ADD COLUMN period_id INTEGER DEFAULT NULL')
        }
        if (tExists('sales_returns') && !hasColumn(db, 'sales_returns', 'period_id')) {
          db.run('ALTER TABLE sales_returns ADD COLUMN period_id INTEGER DEFAULT NULL')
        }

        // ---- period_id backfill ------------------------------------------
        if (tExists('reporting_periods') && tExists('payments') && tExists('bills')) {
          // Lazily open the first period (same boundary rule as
          // reconciliation.currentPeriod) so legacy money rows have a home.
          const open = db.prepare("SELECT period_id FROM reporting_periods WHERE state='open' ORDER BY period_id DESC LIMIT 1")
          const hasOpen = open.step()
          open.free()
          if (!hasOpen) {
            const f = db.prepare('SELECT MIN(paid_at) AS s FROM bills')
            let start = null
            if (f.step()) start = f.getAsObject().s
            f.free()
            if (start) {
              const ins = db.prepare("INSERT INTO reporting_periods (started_at, state, created_at) VALUES (?, 'open', datetime('now','localtime'))")
              ins.run([start])
              ins.free()
            }
          }
          // Period whose [started_at, ended_at) window contains the payment.
          db.run(`
            UPDATE payments SET period_id = (
              SELECT rp.period_id FROM reporting_periods rp
              WHERE rp.started_at <= payments.created_at
                AND (rp.ended_at IS NULL OR payments.created_at < rp.ended_at)
              ORDER BY rp.period_id DESC LIMIT 1)
            WHERE period_id IS NULL AND created_at IS NOT NULL`)
          // Pre-period stragglers land on the open period.
          db.run(`
            UPDATE payments SET period_id = (
              SELECT rp.period_id FROM reporting_periods rp WHERE rp.state='open'
              ORDER BY rp.period_id DESC LIMIT 1)
            WHERE period_id IS NULL`)
          if (tExists('sales_returns')) {
            db.run(`
              UPDATE sales_returns SET period_id = (
                SELECT rp.period_id FROM reporting_periods rp
                WHERE rp.started_at <= sales_returns.created_at
                  AND (rp.ended_at IS NULL OR sales_returns.created_at < rp.ended_at)
                ORDER BY rp.period_id DESC LIMIT 1)
              WHERE period_id IS NULL AND created_at IS NOT NULL`)
            db.run(`
              UPDATE sales_returns SET period_id = (
                SELECT rp.period_id FROM reporting_periods rp WHERE rp.state='open'
                ORDER BY rp.period_id DESC LIMIT 1)
              WHERE period_id IS NULL`)
          }
        }

        // ---- dangling movement links --------------------------------------
        if (tExists('stock_movements') && tExists('bill_items')) {
          // Relink: same bill + same SKU + unclaimed snapshot ΓåÆ recover the
          // reference the pre-fix resync orphaned.
          if (hasColumn(db, 'stock_movements', 'bill_item_id')) {
            const dangling = all(`
              SELECT sm.id, sm.reference_id, sm.inventory_item_id
              FROM stock_movements sm
              WHERE sm.bill_item_id IS NOT NULL
                AND sm.bill_item_id NOT IN (SELECT id FROM bill_items)
                AND sm.reference_type = 'bill'`)
            const find = db.prepare(`
              SELECT id FROM bill_items
              WHERE bill_id = ? AND inventory_item_id IS ?
                AND id NOT IN (SELECT bill_item_id FROM stock_movements WHERE bill_item_id IS NOT NULL)
              ORDER BY id LIMIT 1`)
            const upd = db.prepare('UPDATE stock_movements SET bill_item_id = ? WHERE id = ?')
            for (const m of dangling) {
              find.bind([m.reference_id, m.inventory_item_id])
              const bi = find.step() ? find.getAsObject() : null
              find.reset()
              upd.run([bi ? bi.id : null, m.id])
            }
            find.free()
            upd.free()
            // Anything still dangling ΓåÆ NULL (row is gone for good).
            db.run('UPDATE stock_movements SET bill_item_id = NULL WHERE bill_item_id IS NOT NULL AND bill_item_id NOT IN (SELECT id FROM bill_items)')
          }
          if (hasColumn(db, 'stock_movements', 'order_item_id') && tExists('order_items')) {
            db.run('UPDATE stock_movements SET order_item_id = NULL WHERE order_item_id IS NOT NULL AND order_item_id NOT IN (SELECT id FROM order_items)')
          }
        }

        // ---- phantom blank Γé╣0 bill lines ----------------------------------
        if (tExists('bill_items')) {
          if (hasColumn(db, 'stock_movements', 'bill_item_id')) {
            db.run(`UPDATE stock_movements SET bill_item_id = NULL
                    WHERE bill_item_id IN (
                      SELECT id FROM bill_items
                      WHERE menu_item_id IS NULL AND inventory_item_id IS NULL
                        AND COALESCE(line_total,0) = 0
                        AND (item_name_snapshot IS NULL OR TRIM(item_name_snapshot) = ''))`)
          }
          db.run(`DELETE FROM bill_items
                  WHERE menu_item_id IS NULL AND inventory_item_id IS NULL
                    AND COALESCE(line_total,0) = 0
                    AND (item_name_snapshot IS NULL OR TRIM(item_name_snapshot) = '')`)
        }
      }
    },
    // Per-user screen/feature permissions. NULL = role preset ΓÇö identical
    // behavior to today. Owner sets overrides in Users ΓåÆ Access drawer:
    // { preset: '<role>', overrides: { '<key>': 0|1|2 } }
    //   0 = denied, 1 = allowed, 2 = allowed but owner PIN required at use.
    {
      version: 108,
      description: 'users.permissions ΓÇö per-user screen/feature access overrides',
      up: (db) => {
        if (!hasColumn(db, 'users', 'permissions')) {
          db.run('ALTER TABLE users ADD COLUMN permissions TEXT')
        }
      }
    },
    {
      version: 109,
      description: 'repair orders.status=paid for paid bills (V1 anomaly: paid_at stamped, order left billed)',
      up: (db) => {
        // V1 stamped bills.paid_at without transitioning the order, leaving
        // 'billed' orders under fully-paid bills ΓÇö reports and getTableOrders
        // then treat the table as unsettled. Only 'billed' ΓåÆ 'paid' is safe:
        // 'cancelled' orders belong to voided bills (correct terminal state ΓÇö
        // the void keeps paid_at as audit history) and must NOT be resurrected.
        db.run(`UPDATE orders SET status = 'paid',
                  updated_at = datetime('now','localtime')
                WHERE status = 'billed'
                  AND id IN (
                    SELECT order_id FROM bills
                    WHERE paid_at IS NOT NULL AND COALESCE(is_voided, 0) = 0
                      AND order_id IS NOT NULL
                  )`);
      }
    },
    {
      version: 110,
      description: 'Supplier dues & payments ledger: supplier_dues + supplier_payments tables (port of wine-app phase12)',
      up: (db) => {
        // supplier_dues ΓÇö manual due entries (opening balance, freight,
        // adjustmentΓÇª) not backed by a purchase bill. balance = amount -
        // paid_amount; status flips to 'paid' once covered.
        //
        // supplier_payments ΓÇö the payment LEDGER. Every cash/UPI/cheque sent
        // to a vendor is one or more rows sharing a receipt_no ΓÇö one row per
        // allocation target (a purchase bill, a due entry, or NULL =
        // unallocated advance/credit). Voiding a receipt restores paid_amount
        // on every target it touched.
        //
        // Outstanding for a supplier =
        //   ╬ú(purchase bill balances, non-cancelled)
        //   + ╬ú(open supplier_dues balances)
        //   ΓêÆ ╬ú(unallocated payment chunks still live)
        db.run(`CREATE TABLE IF NOT EXISTS supplier_dues (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
          amount REAL NOT NULL DEFAULT 0,
          paid_amount REAL NOT NULL DEFAULT 0,
          due_date TEXT DEFAULT '',
          notes TEXT DEFAULT '',
          status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','paid','cancelled')),
          created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
          created_by INTEGER REFERENCES users(id) ON DELETE SET NULL
        )`);
        db.run('CREATE INDEX IF NOT EXISTS idx_supplier_dues_supplier ON supplier_dues(supplier_id, status)');

        db.run(`CREATE TABLE IF NOT EXISTS supplier_payments (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          receipt_no TEXT NOT NULL,
          supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
          amount REAL NOT NULL DEFAULT 0,
          payment_method TEXT NOT NULL DEFAULT 'cash',
          paid_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
          notes TEXT DEFAULT '',
          purchase_id INTEGER REFERENCES purchases(id) ON DELETE SET NULL,
          due_id INTEGER REFERENCES supplier_dues(id) ON DELETE SET NULL,
          voided INTEGER NOT NULL DEFAULT 0,
          created_by INTEGER REFERENCES users(id) ON DELETE SET NULL
        )`);
        db.run('CREATE INDEX IF NOT EXISTS idx_supplier_payments_supplier ON supplier_payments(supplier_id, voided)');
        db.run('CREATE INDEX IF NOT EXISTS idx_supplier_payments_receipt ON supplier_payments(receipt_no)');
      }
    },
    {
      version: 111,
      description: 'supplier_payments.paid_to (receiver name — supplier contact or owner) + txn_ref (cheque/UTR/txn no)',
      up: (db) => {
        // Divergent-lineage DBs may stamp 110+ without ever creating the
        // table (the IPC layer already degrades there) — ALTER would abort
        // the whole migration chain, so check the table first.
        const hasTable = db.exec(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='supplier_payments'"
        )[0]?.values?.length > 0;
        if (!hasTable) return;
        if (!hasColumn(db, 'supplier_payments', 'paid_to')) {
          db.run(`ALTER TABLE supplier_payments ADD COLUMN paid_to TEXT DEFAULT ''`)
        }
        if (!hasColumn(db, 'supplier_payments', 'txn_ref')) {
          db.run(`ALTER TABLE supplier_payments ADD COLUMN txn_ref TEXT DEFAULT ''`)
        }
      }
    },
    {
      version: 112,
      description: 'users.phone — optional staff mobile/contact number',
      up: (db) => {
        if (!hasColumn(db, 'users', 'phone')) {
          db.run(`ALTER TABLE users ADD COLUMN phone TEXT DEFAULT ''`)
        }
      }
    },
    {
      version: 113,
      description: 'cloud_approvals — local mirror of remote owner-approval requests (PIN-gate alternative)',
      up: (db) => {
        db.run(`CREATE TABLE IF NOT EXISTS cloud_approvals (
          request_id   TEXT PRIMARY KEY,
          kind         TEXT NOT NULL,
          payload      TEXT,
          status       TEXT NOT NULL DEFAULT 'pending',
          requested_by TEXT,
          decided_by   TEXT,
          decided_at   TEXT,
          result       TEXT,
          created_at   TEXT DEFAULT (datetime('now','localtime'))
        )`)
      }
    },
    {
      version: 114,
      description: 'guest_orders — table-QR guest order requests awaiting staff approval',
      up: (db) => {
        // Guest orders stay OUT of orders.status — a pending request is not an
        // order; staff approval mints the real order + KOT via the existing
        // pipeline. items is a JSON array of sanitized lines (server-priced).
        db.run(`CREATE TABLE IF NOT EXISTS guest_orders (
          id         INTEGER PRIMARY KEY AUTOINCREMENT,
          table_id   INTEGER NOT NULL,
          items      TEXT NOT NULL,
          notes      TEXT,
          status     TEXT NOT NULL DEFAULT 'pending',
          order_id   INTEGER,
          created_at TEXT DEFAULT (datetime('now','localtime')),
          updated_at TEXT DEFAULT (datetime('now','localtime'))
        )`)
      }
    },
    {
      version: 115,
      description: 'users.email nullable — staff may be created with mobile number only',
      up: (db) => {
        const s = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'")
        const row = s.step() ? s.getAsObject() : null
        s.free()
        const ddl = row?.sql
        if (!ddl) return
        // SQLite UNIQUE treats NULLs as distinct — dropping NOT NULL alone
        // makes email optional while the existing autoindex keeps enforcing
        // uniqueness for real addresses. writable_schema patches the stored
        // DDL in place — zero row movement, so referencing FKs (bills,
        // orders, audit_events…) stay intact.
        const patched = ddl
          .replace(/email\s+TEXT\s+UNIQUE\s+NOT\s+NULL/i, 'email TEXT UNIQUE')
          .replace(/email\s+TEXT\s+NOT\s+NULL\s+UNIQUE/i, 'email TEXT UNIQUE')
        if (patched === ddl) return // already nullable or unexpected shape
        db.run('PRAGMA writable_schema=ON')
        const u = db.prepare("UPDATE sqlite_master SET sql=? WHERE type='table' AND name='users'")
        u.run([patched])
        u.free()
        db.run('PRAGMA writable_schema=OFF')
        // Reparse cookie so this live connection sees the relaxed column now.
        try {
          const sv = db.prepare('PRAGMA schema_version')
          const cur = sv.step() ? sv.getAsObject().schema_version : 0
          sv.free()
          db.exec('PRAGMA schema_version = ' + (Number(cur) + 1))
        } catch (_) { /* next launch reparses regardless */ }
        const chk = db.exec('PRAGMA integrity_check')[0]?.values?.[0]?.[0]
        if (chk !== 'ok') throw new Error('users.email patch failed integrity_check: ' + chk)
      }
    },
    {
      // Margin/valuation reports must cost each sale at the cost in force
      // on the sale date, not today's cost — same defect class mrp_history
      // (v79) fixed for MRP. confirmPurchase() appends a row per confirmed
      // line; inventory:update appends on manual cost edits; this backfill
      // rebuilds history from existing purchase lines (rate as-of the
      // invoice date, applying the same purchase-unit conversion the
      // confirm path uses) so pre-existing sales price correctly.
      version: 116,
      description: 'cost_history — cost-per-unit effective-date trail; backfilled from purchase lines by invoice date',
      up: (db) => {
        db.run(`CREATE TABLE IF NOT EXISTS cost_history (
          id                 INTEGER PRIMARY KEY AUTOINCREMENT,
          inventory_item_id  INTEGER NOT NULL REFERENCES inventory_items(id),
          cost_per_unit      REAL,
          recorded_at        TEXT NOT NULL DEFAULT (datetime('now','localtime')),
          source             TEXT,
          purchase_item_id   INTEGER DEFAULT NULL
        )`)
        db.run(`CREATE INDEX IF NOT EXISTS idx_cost_history_item_time
                ON cost_history(inventory_item_id, recorded_at)`)
        try {
          const rows = []
          const q = db.prepare(`
            SELECT pi.id as purchase_item_id, pi.inventory_item_id, pi.rate, pi.unit,
                   ii.unit as stock_unit, ii.purchase_unit, ii.conversion_qty,
                   COALESCE(NULLIF(p.invoice_date,''), NULLIF(p.tp_date,''), date(p.created_at)) as eff_date
            FROM purchase_items pi
            JOIN purchases p ON p.id = pi.purchase_id
            JOIN inventory_items ii ON ii.id = pi.inventory_item_id
            WHERE pi.inventory_item_id IS NOT NULL AND COALESCE(p.status,'') != 'cancelled' AND pi.rate > 0
            ORDER BY eff_date, pi.id`)
          while (q.step()) rows.push(q.getAsObject())
          q.free()
          // Same canonicalization + conversion as PurchaseService.confirmPurchase:
          // a line priced in stock units converts up by the pack factor;
          // otherwise the line rate is already per purchase unit.
          const canon = (u) => String(u || '').trim().toLowerCase().replace(/s$/, '')
          const ins = db.prepare(
            'INSERT INTO cost_history (inventory_item_id, cost_per_unit, recorded_at, source, purchase_item_id) VALUES (?, ?, ?, ?, ?)')
          for (const r of rows) {
            const conv = Number(r.conversion_qty) || 0
            const lineU = canon(r.unit), stockU = canon(r.stock_unit), packU = canon(r.purchase_unit)
            const costRate = (packU && conv > 0 && lineU === stockU && lineU !== packU)
              ? Number(r.rate) * conv : Number(r.rate)
            ins.run([r.inventory_item_id, costRate, String(r.eff_date), 'purchase_backfill', r.purchase_item_id])
          }
          ins.free()
          // Baseline for costed items with no purchase history — same
          // uniform-history approximation as the mrp_history baseline.
          db.run(`INSERT INTO cost_history (inventory_item_id, cost_per_unit, recorded_at, source)
                  SELECT ii.id, ii.cost_per_unit, '2000-01-01 00:00:00', 'baseline'
                  FROM inventory_items ii
                  WHERE ii.cost_per_unit > 0
                    AND NOT EXISTS (SELECT 1 FROM cost_history ch WHERE ch.inventory_item_id = ii.id)`)
        } catch (_) { /* purchase tables absent on minimal test schemas — baseline-only is fine */ }
      }
    },
    {
      version: 117,
      description: 'suppliers.channel — tp/ntp/both vendor typing for the godown purchase-list filter',
      up: (db) => {
        if (!hasColumn(db, 'suppliers', 'channel')) {
          // 'both' default — existing vendors stay visible on both screens
          // until the operator types them; nothing disappears overnight.
          db.run("ALTER TABLE suppliers ADD COLUMN channel TEXT NOT NULL DEFAULT 'both'")
        }
      }
    },
    {
      version: 118,
      description: 'channel-aware costing — cost_history self-heal for divergent DBs + channel column + tp/ntp-aware backfill',
      up: (db) => {
        // Self-heal: divergent-lineage restores can carry the v116 stamp
        // without the table (seen in the field) — CREATE IF NOT EXISTS makes
        // this migration repair them instead of trusting the version chain.
        db.run(`CREATE TABLE IF NOT EXISTS cost_history (
          id                 INTEGER PRIMARY KEY AUTOINCREMENT,
          inventory_item_id  INTEGER NOT NULL REFERENCES inventory_items(id),
          cost_per_unit      REAL,
          recorded_at        TEXT NOT NULL DEFAULT (datetime('now','localtime')),
          source             TEXT,
          purchase_item_id   INTEGER DEFAULT NULL
        )`)
        db.run(`CREATE INDEX IF NOT EXISTS idx_cost_history_item_time
                ON cost_history(inventory_item_id, recorded_at)`)
        // Channel — 'tp' / 'ntp' / NULL. NULL rows (master-cost edits,
        // baselines) apply to BOTH channels as fallback; purchase-derived
        // rows carry their purchase's excise visibility, matching the pool
        // replay rule exactly: excise_exempt purchase → 'ntp', else 'tp'.
        if (!hasColumn(db, 'cost_history', 'channel')) {
          db.run("ALTER TABLE cost_history ADD COLUMN channel TEXT DEFAULT NULL")
        }
        try {
          // Backfill channel on rows already linked to purchase lines
          // (healthy v116 DBs) — idempotent, only touches NULL rows.
          db.run(`UPDATE cost_history SET channel = (
                    SELECT CASE WHEN COALESCE(p.excise_exempt,0) = 1 THEN 'ntp' ELSE 'tp' END
                    FROM purchase_items pi JOIN purchases p ON p.id = pi.purchase_id
                    WHERE pi.id = cost_history.purchase_item_id)
                  WHERE purchase_item_id IS NOT NULL AND channel IS NULL`)
          // Purchase-line backfill, per-row guarded so re-runs never duplicate
          // (v116 may have already backfilled on healthy DBs).
          const rows = []
          const q = db.prepare(`
            SELECT pi.id as purchase_item_id, pi.inventory_item_id, pi.rate, pi.unit,
                   ii.unit as stock_unit, ii.purchase_unit, ii.conversion_qty,
                   COALESCE(NULLIF(p.invoice_date,''), NULLIF(p.tp_date,''), date(p.created_at)) as eff_date,
                   CASE WHEN COALESCE(p.excise_exempt,0) = 1 THEN 'ntp' ELSE 'tp' END as ch
            FROM purchase_items pi
            JOIN purchases p ON p.id = pi.purchase_id
            JOIN inventory_items ii ON ii.id = pi.inventory_item_id
            WHERE pi.inventory_item_id IS NOT NULL AND COALESCE(p.status,'') != 'cancelled' AND pi.rate > 0
              AND NOT EXISTS (SELECT 1 FROM cost_history ch WHERE ch.purchase_item_id = pi.id)
            ORDER BY eff_date, pi.id`)
          while (q.step()) rows.push(q.getAsObject())
          q.free()
          const canon = (u) => String(u || '').trim().toLowerCase().replace(/s$/, '')
          const ins = db.prepare(
            'INSERT INTO cost_history (inventory_item_id, cost_per_unit, recorded_at, source, purchase_item_id, channel) VALUES (?, ?, ?, ?, ?, ?)')
          for (const r of rows) {
            const conv = Number(r.conversion_qty) || 0
            const lineU = canon(r.unit), stockU = canon(r.stock_unit), packU = canon(r.purchase_unit)
            const costRate = (packU && conv > 0 && lineU === stockU && lineU !== packU)
              ? Number(r.rate) * conv : Number(r.rate)
            ins.run([r.inventory_item_id, costRate, String(r.eff_date), 'purchase_backfill', r.purchase_item_id, r.ch])
          }
          ins.free()
          // Baseline for costed items with no purchase history — channel-less
          // (applies to both pools), same uniform-history approximation as v116.
          db.run(`INSERT INTO cost_history (inventory_item_id, cost_per_unit, recorded_at, source)
                  SELECT ii.id, ii.cost_per_unit, '2000-01-01 00:00:00', 'baseline'
                  FROM inventory_items ii
                  WHERE ii.cost_per_unit > 0
                    AND NOT EXISTS (SELECT 1 FROM cost_history ch WHERE ch.inventory_item_id = ii.id)`)
        } catch (_) { /* purchase tables absent on minimal test schemas — baseline-only is fine */ }
      }
    },
  ]

  const currentVersion = getSchemaVersion(db)
  console.log('DB: current schema version:', currentVersion)

  // Create schema_version table if it doesn't exist (for backward compatibility)
  try {
    db.run("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY, applied_at TEXT, description TEXT)")
  } catch (e) {
    console.log('DB: failed to create schema_version table:', e.message)
  }

  for (const migration of migrations) {
    if (migration.version <= currentVersion) {
      continue
    }
    console.log('DB: running migration ' + migration.version + ': ' + migration.description)
    try {
      db.run('BEGIN TRANSACTION')
      migration.up(db)
      const stmt = db.prepare("INSERT INTO schema_version (version, applied_at, description) VALUES (?, datetime('now','localtime'), ?)")
      stmt.run([migration.version, migration.description])
      stmt.free()
      db.run('COMMIT')
      console.log('DB: migration ' + migration.version + ' completed')
    } catch (e) {
      try { db.run('ROLLBACK') } catch (_) {}
      console.log('DB: migration ' + migration.version + ' failed: ' + e.message)
      console.log('DB: migration error details:', e.stack)
      
      // If pre-upgrade backup exists, restore it
      if (preUpgradeBackupPath && fs.existsSync(preUpgradeBackupPath)) {
        console.log('DB: attempting rollback from pre-upgrade backup:', preUpgradeBackupPath)
        try {
          const dbPath = getDbPath()
          const backupBuffer = fs.readFileSync(preUpgradeBackupPath)
          const backupDb = new SQL.Database(backupBuffer)
          const backupData = backupDb.export()
          const backupBuffer2 = Buffer.from(backupData)
          fs.writeFileSync(dbPath, backupBuffer2)
          db.close()
          db = new SQL.Database(backupBuffer2)
          db.run('PRAGMA foreign_keys = ON')
          console.log('DB: successfully restored from pre-upgrade backup')
        } catch (restoreError) {
          console.log('DB: failed to restore from pre-upgrade backup:', restoreError.message)
        }
      }
      
      throw new Error(`Migration ${migration.version} (${migration.description}) failed: ${e.message}`)
    }
  }
}

function runAutoSeed() {
  // Only seed if menu is completely empty
  const menuCount = db.prepare(
    'SELECT COUNT(*) as c FROM menu_items'
  ).getAsObject({}).c

  const alreadySeeded = db.prepare(
    "SELECT value FROM settings WHERE key='auto_seeded'"
  ).getAsObject({})?.value

  if (alreadySeeded === 'true') {
    console.log('Auto-seed: already seeded, skipping')
    return
  }

  console.log('Auto-seed: fresh database detected, seeding...')

  try {
    // STEP 1 — Insert categories
    db.run(
      "INSERT INTO categories (name, icon, sort_order) VALUES ('Starters', '🍢', 1)"
    )
    db.run(
      "INSERT INTO categories (name, icon, sort_order) VALUES ('Main Course', '🍛', 2)"
    )
    db.run(
      "INSERT INTO categories (name, icon, sort_order) VALUES ('Liquor', '🥃', 3)"
    )

    console.log('Auto-seed: inserted 3 categories')

    // Get category IDs
    const startersId = db.prepare(
      "SELECT id FROM categories WHERE name='Starters'"
    ).getAsObject({}).id

    const mainId = db.prepare(
      "SELECT id FROM categories WHERE name='Main Course'"
    ).getAsObject({}).id

    const liquorCatId = db.prepare(
      "SELECT id FROM categories WHERE name='Liquor'"
    ).getAsObject({}).id

    if (!startersId || !mainId || !liquorCatId) {
      console.error('Auto-seed: failed to get category IDs')
      return
    }

    // STEP 2 — Insert starter items
    const starters = [
      ['Matki Fry', 100],
      ['Chana Fry', 100],
      ['Chana Garlic', 120],
      ['Masala Papad', 40],
      ['Roast Papad', 20],
      ['Fry Papad', 30],
      ['Chicken Fry', 150],
      ['Chicken Roast', 150],
    ]

    for (const [name, price] of starters) {
      db.run(
        `INSERT INTO menu_items (category_id, name, price, is_available, category) VALUES (${startersId}, '${name}', ${price}, 1, 'Starters')`
      )
    }

    console.log('Auto-seed: inserted 8 starter items')

    // STEP 3 — Insert main course items
    const mainCourse = [
      ['Methi Masala', 120],
      ['Baigan Masala', 120],
      ['Dal Tadka', 130],
      ['Dal Fry', 120],
      ['Paneer Masala', 180],
      ['Kaju Kari', 180],
      ['Shev Bhaji', 120],
      ['Chicken per plate', 180],
      ['Chicken Handi Half', 500],
      ['Chicken Handi Full', 1000],
      ['Andakari', 150],
    ]

    for (const [name, price] of mainCourse) {
      db.run(
        `INSERT INTO menu_items (category_id, name, price, is_available, category) VALUES (${mainId}, '${name}', ${price}, 1, 'Main Course')`
      )
    }

    console.log('Auto-seed: inserted 11 main course items')

    // STEP 4 — Mark as seeded
    db.run(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('auto_seeded', 'true')"
    )
    db.run(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('menu_seeded', 'true')"
    )

    // Save database
    saveDb()

    console.log('Auto-seed: complete — 3 categories, 19 menu items')

  } catch (e) {
    console.error('Auto-seed failed:', e.message)
    // Do not throw — app should still work even if seed fails
  }
}

async function initDb() {
  const os = require('os');
  const logPath = path.join(os.homedir(), 'hotel-krishiraj-debug.log');
  const log = (msg) => {
    const timestamp = new Date().toISOString();
    const logMsg = `[${timestamp}] ${msg}\n`;
    try {
      fs.appendFileSync(logPath, logMsg);
    } catch (e) {
      // Ignore if log file can't be written
    }
    console.log(msg);
  };

  console.log('DB: initDb started');

  // Initialize sql.js with WASM file location
  const sqlJsWasmPath = app.isPackaged
    ? path.join(
        process.resourcesPath,
        'app.asar.unpacked',
        'node_modules',
        'sql.js',
        'dist'
      )
    : path.join(__dirname, '../node_modules/sql.js/dist');

  console.log('DB: sqlJsPath:', sqlJsWasmPath);
  console.log('DB: calling initSqlJs with locateFile...');
  SQL = await initSqlJs({
    locateFile: file => path.join(sqlJsWasmPath, file)
  });
  console.log('DB: initSqlJs completed successfully');

  // Legacy single-file install? Move it into clients/<restaurant>/ first,
  // then resolve the active client's db path.
  migrateLegacyDbIfNeeded();
  const dbPath = getDbPath();
  activeDbPath = dbPath;
  console.log('DB: active client dbPath: ' + dbPath);

  // Load existing database or create new one
  let dbBuffer;
  let validationFailed = false;
  let autoRestored = false;
  
  if (fs.existsSync(dbPath)) {
    // Validate database BEFORE backup (production principle: only backup healthy databases)
    console.log('DB: validating existing database...');
    if (!isValidSQLiteDatabase(dbPath)) {
      console.log('DB: validation failed - database appears corrupted');
      validationFailed = true;
      
      // Try to auto-restore from backup before marking as corrupted
      const backups = discoverBackups(dbPath);
      let restoredFromBackup = false;
      
      if (backups.length > 0) {
        console.log('DB: attempting auto-restore from backup...');
        for (const backup of backups) {
          if (isValidSQLiteDatabase(backup.path)) {
            try {
              console.log('DB: restoring from backup:', backup.path);
              const backupBuffer = fs.readFileSync(backup.path);
              db = new SQL.Database(backupBuffer);
              dbBuffer = backupBuffer;
              restoredFromBackup = true;
              autoRestored = true;
              console.log('DB: successfully restored from backup');
              break;
            } catch (restoreError) {
              console.log('DB: failed to restore from backup:', restoreError.message);
            }
          }
        }
      }
      
      if (!restoredFromBackup) {
        console.log('DB: no valid backup found, preserving corrupted database');
        // Preserve corrupted database for manual recovery
        preserveCorruptedDatabase(dbPath);
        // Create empty database - will trigger recovery dialog
        db = new SQL.Database();
      }
    } else {
      console.log('DB: validation passed');
      dbBuffer = fs.readFileSync(dbPath);
      db = new SQL.Database(dbBuffer);

      // Create POST-VALIDATION backup (only after validation passes)
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const appVersion = app.getVersion()
      const autoBackupDir = path.join(path.dirname(dbPath), 'backups', 'auto')
      if (!fs.existsSync(autoBackupDir)) {
        fs.mkdirSync(autoBackupDir, { recursive: true })
      }
      const postValidationBackupPath = path.join(autoBackupDir, `hotel-krishiraj-post-validation-v${appVersion}-${timestamp}.db`)
      try {
        // Atomic backup write: temp file + rename — flush first so the
        // backup captures in-memory state, not a pre-flush file.
        flushDbNow()
        const tempBackupPath = postValidationBackupPath + '.tmp'
        fs.copyFileSync(dbPath, tempBackupPath)
        // Validate the backup before committing
        if (isValidSQLiteDatabase(tempBackupPath)) {
          fs.renameSync(tempBackupPath, postValidationBackupPath)
          console.log('DB: post-validation backup created:', postValidationBackupPath)
          createBackupMetadata(postValidationBackupPath, 'post-validation', db)
        } else {
          fs.unlinkSync(tempBackupPath)
          console.log('DB: backup validation failed, backup not saved')
        }
      } catch (e) {
        console.log('DB: failed to create post-validation backup:', e.message)
        // Clean up temp file if it exists
        const tempBackupPath = postValidationBackupPath + '.tmp'
        if (fs.existsSync(tempBackupPath)) {
          try {
            fs.unlinkSync(tempBackupPath)
          } catch (cleanupError) {
            console.log('DB: failed to cleanup temp backup file:', cleanupError.message)
          }
        }
      }
    }
  } else {
    console.log('DB: no existing database found, creating new one');
    // First launch: if the installer bundled a production seed DB, copy it
    // into userData instead of creating an empty DB that receives the
    // legacy built-in demo seed. Existing userData DBs always take
    // precedence — this branch only runs when the client db is absent.
    const seedDbPath = app.isPackaged
      ? path.join(process.resourcesPath, 'seed', DB_FILE)
      : path.join(__dirname, '..', 'resources', 'seed', DB_FILE);
    let seededFromBundle = false;
    try {
      if (fs.existsSync(seedDbPath)) {
        if (isValidSQLiteDatabase(seedDbPath)) {
          fs.copyFileSync(seedDbPath, dbPath);
          dbBuffer = fs.readFileSync(dbPath);
          db = new SQL.Database(dbBuffer);
          seededFromBundle = true;
          console.log('DB: initialized from bundled seed database:', seedDbPath);
        } else {
          console.log('DB: bundled seed database failed validation, using fresh database');
        }
      } else {
        console.log('DB: no bundled seed database found at:', seedDbPath);
      }
    } catch (e) {
      console.log('DB: bundled seed copy failed, falling back to fresh database:', e.message);
    }
    if (!seededFromBundle) {
      db = new SQL.Database();
    }
  }

  // Enable foreign key enforcement
  db.run('PRAGMA foreign_keys = ON');

  // Run schema only on truly empty databases (no tables)
  const tableCheckStmt = db.prepare("SELECT name FROM sqlite_master WHERE type='table' LIMIT 1");
  const hasTables = tableCheckStmt.step();
  tableCheckStmt.free();
  
  if (!hasTables) {
    console.log('DB: empty database, running schema');
    db.run(SCHEMA);
  } else {
    console.log('DB: existing database found, skipping schema');
  }

  // Automatic pre-upgrade backup: if app version changed and database has data,
  // create a tagged backup before any migrations run.
  const appVersion = app.getVersion()
  const lastVersionStmt = db.prepare("SELECT value FROM settings WHERE key='app_version_last_run'")
  let lastVersion = null
  if (lastVersionStmt.step()) {
    lastVersion = lastVersionStmt.getAsObject().value
  }
  lastVersionStmt.free()

  const userCountForUpgradeStmt = db.prepare('SELECT COUNT(*) as count FROM users')
  userCountForUpgradeStmt.step()
  const userCountForUpgrade = userCountForUpgradeStmt.getAsObject().count
  userCountForUpgradeStmt.free()

  let preUpgradeBackupPath = null
  if (lastVersion && lastVersion !== appVersion && userCountForUpgrade > 0 && fs.existsSync(dbPath)) {
    const upgradeBackupDir = path.join(app.getPath('documents'), 'SamindraBackups')
    const localUpgradeBackupDir = path.join(path.dirname(dbPath), 'backups', 'auto')
    if (!fs.existsSync(upgradeBackupDir)) fs.mkdirSync(upgradeBackupDir, { recursive: true })
    if (!fs.existsSync(localUpgradeBackupDir)) fs.mkdirSync(localUpgradeBackupDir, { recursive: true })

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const fileName = `hotel-krishiraj-pre-upgrade-v${lastVersion}-to-v${appVersion}-${timestamp}.db`
    try {
      // Atomic backup write with validation for Documents location
      const docsBackupPath = path.join(upgradeBackupDir, fileName)
      const docsTempPath = docsBackupPath + '.tmp'
      fs.copyFileSync(dbPath, docsTempPath)
      if (isValidSQLiteDatabase(docsTempPath)) {
        fs.renameSync(docsTempPath, docsBackupPath)
        console.log('DB: pre-upgrade backup created in Documents for version change ' + lastVersion + ' -> ' + appVersion)
        createBackupMetadata(docsBackupPath, 'pre-upgrade', db)
      } else {
        fs.unlinkSync(docsTempPath)
        console.log('DB: pre-upgrade backup validation failed in Documents, backup not saved')
      }

      // Atomic backup write with validation for AppData location
      const localBackupPath = path.join(localUpgradeBackupDir, fileName)
      const localTempPath = localBackupPath + '.tmp'
      fs.copyFileSync(dbPath, localTempPath)
      if (isValidSQLiteDatabase(localTempPath)) {
        fs.renameSync(localTempPath, localBackupPath)
        console.log('DB: pre-upgrade backup created in AppData for version change ' + lastVersion + ' -> ' + appVersion)
        createBackupMetadata(localBackupPath, 'pre-upgrade', db)
        preUpgradeBackupPath = localBackupPath
      } else {
        fs.unlinkSync(localTempPath)
        console.log('DB: pre-upgrade backup validation failed in AppData, backup not saved')
      }
    } catch (e) {
      console.log('DB: failed to create pre-upgrade backup: ' + e.message)
      // Clean up temp files if they exist
      const docsTempPath = path.join(upgradeBackupDir, fileName + '.tmp')
      const localTempPath = path.join(localUpgradeBackupDir, fileName + '.tmp')
      if (fs.existsSync(docsTempPath)) {
        try { fs.unlinkSync(docsTempPath) } catch (cleanupError) { console.log('DB: failed to cleanup temp file:', cleanupError.message) }
      }
      if (fs.existsSync(localTempPath)) {
        try { fs.unlinkSync(localTempPath) } catch (cleanupError) { console.log('DB: failed to cleanup temp file:', cleanupError.message) }
      }
    }
  }

  // Persist current app version (after potential pre-upgrade backup)
  try {
    const versionStmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
    versionStmt.run(['app_version_last_run', appVersion])
    versionStmt.free()
  } catch (e) {
    console.log('DB: failed to save app_version_last_run: ' + e.message)
  }

  // Run versioned, transactional migrations
  runMigrations(db, preUpgradeBackupPath)

  // NOTE: Automatic backup restore removed from initDb
  // Recovery is now handled via user-facing recovery dialog in main.js
  // This prevents unexpected data replacement without user consent
  // The discoverBackups() function is available for the recovery dialog

  // Insert default settings if not present
  console.log('DB: inserting default settings if not present...')
  const settingsStmt = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  const defaults = [
    ['restaurant_name', 'HotelBarDost Bar & Restaurant'],
    ['restaurant_address', ''],
    ['restaurant_phone', ''],
    ['restaurant_email', ''],
    ['restaurant_gstin', ''],
    ['food_gst_percent', '5'],
    ['liquor_gst_percent', '28'],
    ['currency_symbol', '₹'],
    ['bill_prefix', 'BILL'],
    ['bill_starting_number', '1'],
    ['service_charge_enabled', 'false'],
    ['service_charge_percent', '10'],
    ['thermal_printer_name', ''],
    ['thermal_paper_size', '80mm'],
    ['thermal_copies', '1'],
    ['thermal_font_size', 'medium'],
    ['receipt_footer_text', ''],
    ['thermal_auto_print', 'false'],
    // HID barcode scanners act as keyboards — the POS listener is opt-out,
    // this flag only gates whether scans add items on billing screens.
    ['barcode_scanner_enabled', 'true'],
    // Kitchen/bar ticket printers — each station independently toggleable;
    // empty name falls back to thermal_printer_name at print time.
    ['kot_print_enabled', 'true'],
    ['kot_printer_name', ''],
    ['bar_print_enabled', 'true'],
    ['bar_printer_name', ''],
    ['opening_time', '10:00'],
    ['closing_time', '23:00'],
    ['last_restaurant_name', ''],
    ['last_restaurant_logo', '🍷'],
    ['session_timeout_hours', '24'],
    ['require_pin_on_resume', 'false'],
    ['lock_screen_after_idle', 'false'],
    ['owner_autologin_enabled', 'true'],
    ['setup_complete', 'false'],
    ['excise_licence_number', ''],
    ['excise_licence_type', 'FL-III'],
    ['excise_district', 'Jalna'],
    ['excise_capacity', ''],
    ['excise_address', ''],
    // Owner-only visibility mode — hides direct-purchase (no-TP) references
    // from operational UI/reports. Written ONLY via settings:setNonTpHidden
    // (PIN-gated); the generic setters refuse this key.
    ['hide_non_tp', 'false'],
    // Periodic data cycle (electron/ipc/cycle.js) — owner picks period +
    // keep/wipe scopes; backup always precedes any delete. Keys are
    // PROTECTED — written only via cycle:setConfig (PIN-gated).
    ['cycle_enabled', 'false'],
    ['cycle_period_days', '15'],
    ['cycle_scopes', '[]'],
    ['cycle_restart_numbering', 'true'],
    ['cycle_last_reset_at', ''],
    // Billing policy: 'menu' = charge menu price; 'mrp' = charge the 'mrp'
    // tier for SKU-linked sealed bottles (pegs fall back to menu price).
    ['price_display_mode', 'menu'],
  ];

  for (const [key, value] of defaults) {
    settingsStmt.run([key, value]);
  }
  settingsStmt.free();
  console.log('DB: inserted default settings');

  // Seed default 10 tables if none exist
  console.log('DB: seeding default tables if none exist...')
  try {
    const tableCountStmt = db.prepare("SELECT COUNT(*) as count FROM tables");
    let countResult = null;
    if (tableCountStmt.step()) {
      countResult = tableCountStmt.getAsObject();
    }
    tableCountStmt.free();

    if (!countResult || countResult.count === 0) {
      console.log('DB: no tables found, seeding 10 default tables')
      const tableStmt = db.prepare('INSERT OR IGNORE INTO tables (table_number, capacity, floor_name, status) VALUES (?, ?, ?, ?)');
      const defaultTables = [
        ['T-01', 2, 'Ground Floor', 'available'],
        ['T-02', 2, 'Ground Floor', 'available'],
        ['T-03', 2, 'Ground Floor', 'available'],
        ['T-04', 4, 'Ground Floor', 'available'],
        ['T-05', 4, 'Ground Floor', 'available'],
        ['T-06', 4, 'Ground Floor', 'available'],
        ['T-07', 4, 'Ground Floor', 'available'],
        ['T-08', 6, 'Ground Floor', 'available'],
        ['T-09', 6, 'Ground Floor', 'available'],
        ['T-10', 8, 'Ground Floor', 'available'],
      ];
      for (const table of defaultTables) {
        tableStmt.run(table);
      }
      tableStmt.free();
      saveDb();
      console.log('DB: seeded 10 default tables');
    } else {
      console.log('DB: tables already exist, skipping default table seeding')
    }
  } catch (e) {
    console.error('DB: error seeding default tables:', e);
  }

  // Auto-seed on first launch if DB is empty (only after backup restore attempt)
  console.log('DB: running auto-seed...')
  runAutoSeed()

  reconcileOrderAndTableState()

  // Save database to file
  console.log('DB: saving database to file...')
  saveDb();
  console.log('DB: database saved successfully');

  // Daily auto-backup on startup (if no backup in last 24 hours)
  const backupDir = path.join(app.getPath('userData'), 'backups');
  const autoBackupDir = path.join(backupDir, 'auto');
  const docsBackupDir = path.join(app.getPath('documents'), 'SamindraBackups');
  if (fs.existsSync(dbPath)) {
    const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000
    let latestBackupTime = 0
    if (fs.existsSync(docsBackupDir)) {
      const files = fs.readdirSync(docsBackupDir)
        .filter(f => f.endsWith('.db'))
        .map(f => ({ path: path.join(docsBackupDir, f) }))
      for (const f of files) {
        try {
          const stat = fs.statSync(f.path)
          if (stat.mtimeMs > latestBackupTime) latestBackupTime = stat.mtimeMs
        } catch (_) {}
      }
    }
    if (latestBackupTime < oneDayAgo) {
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
      const appVersion = app.getVersion()
      const fileName = `hotel-krishiraj-auto-v${appVersion}-${timestamp}.db`
      try {
        if (!fs.existsSync(docsBackupDir)) fs.mkdirSync(docsBackupDir, { recursive: true })
        if (!fs.existsSync(autoBackupDir)) fs.mkdirSync(autoBackupDir, { recursive: true })

        // Atomic backup write with validation for Documents location
        flushDbNow()
        const docsBackupPath = path.join(docsBackupDir, fileName)
        const docsTempPath = docsBackupPath + '.tmp'
        fs.copyFileSync(dbPath, docsTempPath)
        if (isValidSQLiteDatabase(docsTempPath)) {
          fs.renameSync(docsTempPath, docsBackupPath)
          console.log('DB: daily auto-backup created in Documents:', fileName)
          createBackupMetadata(docsBackupPath, 'auto', db)
        } else {
          fs.unlinkSync(docsTempPath)
          console.log('DB: daily auto-backup validation failed in Documents, backup not saved')
        }

        // Atomic backup write with validation for AppData location
        const localBackupPath = path.join(autoBackupDir, fileName)
        const localTempPath = localBackupPath + '.tmp'
        fs.copyFileSync(dbPath, localTempPath)
        if (isValidSQLiteDatabase(localTempPath)) {
          fs.renameSync(localTempPath, localBackupPath)
          console.log('DB: daily auto-backup created in AppData:', fileName)
          createBackupMetadata(localBackupPath, 'auto', db)

          // Cloud outbox — queue the daily snapshot for archive upload.
          // Lazy require avoids a require-cycle with cloud/outbox; failures
          // never undo a valid local backup.
          try {
            const outbox = require('../electron/cloud/outbox');
            outbox.enqueueBackup({
              kind: 'daily_auto',
              businessDate: new Date().toISOString().slice(0, 10),
              filePath: localBackupPath,
            });
            try { require('../electron/cloud/uploader').kick(); } catch (_) {}
          } catch (e) {
            console.warn('DB: cloud outbox enqueue failed:', e.message);
          }
        } else {
          fs.unlinkSync(localTempPath)
          console.log('DB: daily auto-backup validation failed in AppData, backup not saved')
        }
      } catch (e) {
        console.log('DB: daily auto-backup failed: ' + e.message)
        // Clean up temp files if they exist
        const docsTempPath = path.join(docsBackupDir, fileName + '.tmp')
        const localTempPath = path.join(autoBackupDir, fileName + '.tmp')
        if (fs.existsSync(docsTempPath)) {
          try { fs.unlinkSync(docsTempPath) } catch (cleanupError) { console.log('DB: failed to cleanup temp file:', cleanupError.message) }
        }
        if (fs.existsSync(localTempPath)) {
          try { fs.unlinkSync(localTempPath) } catch (cleanupError) { console.log('DB: failed to cleanup temp file:', cleanupError.message) }
        }
      }
    } else {
      console.log('DB: recent backup exists, skipping daily auto-backup')
    }
  }

  // Cleanup temp files and old restore backups on startup
  console.log('DB: cleaning up temp files in:', backupDir);
  cleanupTempFiles(backupDir);
  console.log('DB: cleaning up old restore backups...')
  cleanupOldRestoreBackups(dbPath);
  console.log('DB: rotating local auto-backups...')
  rotateBackups(autoBackupDir, 10, 'hotel-krishiraj-')
  console.log('DB: rotating Documents backups...')
  rotateBackups(docsBackupDir, 15, 'hotel-krishiraj-')

  console.log('DB initialized at:', dbPath);
  console.log('DB: initialization complete at:', dbPath);
  console.log('DB: validationFailed:', validationFailed);
  console.log('DB: autoRestored:', autoRestored);
  return { db, autoRestored, validationFailed };
}

// Write-behind persistence — saveDb() only marks the in-memory DB dirty and
// schedules a single flush per burst instead of serializing the whole DB to
// disk on every write (the old behavior froze the main thread per op).
// flushDbNow() forces the synchronous export+write — use it at commit
// boundaries (money, quit, backup) and before any code reads the DB FILE.
const FLUSH_DEBOUNCE_MS = 1500;
const FLUSH_MAX_STALE_MS = 15000;
let dbDirty = false;
let flushTimer = null;
let firstDirtyAt = 0;
// Health telemetry — sql.js exports the whole DB every flush, so flush time
// and file size grow together; the Settings chip warns on either.
let lastFlushMs = 0;
let lastFlushAt = null;

function flushDbNow() {
  if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
  if (!db) { dbDirty = false; firstDirtyAt = 0; return; }
  const dbPath = getDbPath();
  const t0 = Date.now();
  const data = db.export();
  const buffer = Buffer.from(data);

  // Atomic write: write to temp file first, then rename
  const tempPath = `${dbPath}.tmp`;
  fs.writeFileSync(tempPath, buffer);
  fs.renameSync(tempPath, dbPath);
  lastFlushMs = Date.now() - t0;
  lastFlushAt = new Date().toISOString();
  dbDirty = false;
  firstDirtyAt = 0;
}

// Snapshot for the Settings health chip + startup log. Thresholds chosen so a
// healthy bar (a few MB/yr) never trips; >50MB or >500ms means the sql.js
// full-export model is starting to hurt and it's time for node:sqlite.
const DB_WARN_BYTES = 50 * 1024 * 1024;
const DB_WARN_FLUSH_MS = 500;
function getDbHealth() {
  let bytes = 0;
  try { bytes = fs.statSync(getDbPath()).size; } catch (_) {}
  const warn = bytes > DB_WARN_BYTES || lastFlushMs > DB_WARN_FLUSH_MS;
  return { bytes, lastFlushMs, lastFlushAt, warn };
}

function saveDb() {
  if (!db) return;
  // NOTE: the stock-pools cache is NOT invalidated here — its 30s TTL bounds
  // staleness, and invalidating on every write forced a full stock_movements
  // replay per save (UI-blocking as the table grows).
  if (!dbDirty) firstDirtyAt = Date.now();
  dbDirty = true;
  // Continuous write bursts still flush at the staleness cap — the file is
  // never more than FLUSH_MAX_STALE_MS behind memory.
  if (Date.now() - firstDirtyAt >= FLUSH_MAX_STALE_MS) { flushDbNow(); return; }
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    try { flushDbNow(); } catch (e) { console.error('DB: deferred flush failed:', e.message); }
  }, FLUSH_DEBOUNCE_MS);
  if (flushTimer.unref) flushTimer.unref();
}

function closeDb() {
  if (db) {
    flushDbNow();
    db.close();
    db = null;
  }
  activeDbPath = null;
}

function reloadDb({ flush = true } = {}) {
  if (db) {
    // Callers that have just REPLACED the db file on disk (backup:restore) must
    // pass flush: false — flushing here would write stale in-memory state over
    // the new file and silently undo the restore.
    if (flush) flushDbNow(); // don't drop deferred writes on reload
    db.close();
  }
  return initDb();
}

function isValidSQLiteDatabase(filePath) {
  try {
    if (!fs.existsSync(filePath)) {
      return false;
    }

    const stats = fs.statSync(filePath);
    if (stats.size < 100) {
      console.log('DB validation: file too small', stats.size);
      return false;
    }

    // Check SQLite header (first 16 bytes should be "SQLite format 3\0")
    const fd = fs.openSync(filePath, 'r');
    const header = Buffer.alloc(16);
    fs.readSync(fd, header, 0, 16, 0);
    fs.closeSync(fd);

    const sqliteHeader = 'SQLite format 3\0';
    if (header.toString('utf8', 0, 16) !== sqliteHeader) {
      console.log('DB validation: invalid SQLite header');
      console.log('Header bytes:', header.slice(0, 16).toString('hex'));
      return false;
    }

    // Try to open with sql.js to validate
    const buffer = fs.readFileSync(filePath);
    const testDb = new SQL.Database(buffer);

    // Run integrity check
    const integrityStmt = testDb.prepare('PRAGMA integrity_check');
    let integrityOk = false;
    if (integrityStmt.step()) {
      const integrityResult = integrityStmt.getAsObject();
      integrityOk = integrityResult.integrity_check === 'ok';
    }
    integrityStmt.free();
    if (!integrityOk) {
      console.log('DB validation: integrity_check failed');
      testDb.close();
      return false;
    }

    // Verify database has at least some tables (lenient validation for backward compatibility)
    // Don't require specific table names - old databases may have different schemas
    // Just check if it's a valid database with tables, not an empty/corrupted file
    const tableCountStmt = testDb.prepare("SELECT COUNT(*) as count FROM sqlite_master WHERE type='table'");
    const tableCountResult = tableCountStmt.getAsObject();
    tableCountStmt.free();
    
    if (!tableCountResult || tableCountResult.count === 0) {
      console.log('DB validation: database has no tables');
      testDb.close();
      return false;
    }

    testDb.close();
    return true;
  } catch (e) {
    console.log('DB validation failed:', e.message);
    return false;
  }
}

function preserveCorruptedDatabase(dbPath) {
  try {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const corruptedPath = `${dbPath}.corrupted.${timestamp}`;
    fs.renameSync(dbPath, corruptedPath);
    console.log('Preserved corrupted database to:', corruptedPath);
    return corruptedPath;
  } catch (e) {
    console.error('Failed to preserve corrupted database:', e.message);
    return null;
  }
}

function createBackupMetadata(backupPath, backupType, dbInstance) {
  try {
    const metadata = {
      version: (app && typeof app.getVersion === 'function' ? app.getVersion() : 'dev'),
      type: backupType,
      created_at: new Date().toISOString(),
      file_size: fs.statSync(backupPath).size,
      schema_version: 0,
      user_count: 0,
      table_count: 0,
      order_count: 0
    };

    // Read database metadata if database instance provided
    if (dbInstance) {
      try {
        // Get schema version
        const schemaVersionStmt = dbInstance.prepare('SELECT MAX(version) as v FROM schema_version');
        if (schemaVersionStmt.step()) {
          metadata.schema_version = schemaVersionStmt.getAsObject().v || 0;
        }
        schemaVersionStmt.free();

        // Get user count
        const userCountStmt = dbInstance.prepare('SELECT COUNT(*) as c FROM users');
        if (userCountStmt.step()) {
          metadata.user_count = userCountStmt.getAsObject().c;
        }
        userCountStmt.free();

        // Get table count
        const tableCountStmt = dbInstance.prepare('SELECT COUNT(*) as c FROM tables');
        if (tableCountStmt.step()) {
          metadata.table_count = tableCountStmt.getAsObject().c;
        }
        tableCountStmt.free();

        // Get order count
        const orderCountStmt = dbInstance.prepare('SELECT COUNT(*) as c FROM orders');
        if (orderCountStmt.step()) {
          metadata.order_count = orderCountStmt.getAsObject().c;
        }
        orderCountStmt.free();
      } catch (e) {
        console.warn('Failed to read database metadata for backup:', e.message);
      }
    }

    // Write metadata JSON file
    const metadataPath = backupPath + '.json';
    fs.writeFileSync(metadataPath, JSON.stringify(metadata, null, 2));
    console.log('Backup metadata created:', metadataPath);
    return metadataPath;
  } catch (e) {
    console.error('Failed to create backup metadata:', e.message);
    return null;
  }
}

function getDbFilePath() {
  return getDbPath();
}

function getFreeDiskSpace(folderPath) {
  try {
    const stats = fs.statSync(folderPath);
    // On Windows, we can't easily get free space without native modules
    // Return a large number to indicate unknown but assume sufficient
    // This is a conservative approach - we'll check actual file operations
    return Number.MAX_SAFE_INTEGER;
  } catch (e) {
    console.warn('Could not check disk space:', e.message);
    return Number.MAX_SAFE_INTEGER;
  }
}

function rotateBackups(backupDir, maxCount, filePattern = 'hotel-krishiraj-') {
  try {
    if (!fs.existsSync(backupDir)) return;
    
    const files = fs.readdirSync(backupDir)
      .filter(f => f.startsWith(filePattern) && f.endsWith('.db'))
      .map(f => ({
        name: f,
        path: path.join(backupDir, f),
        mtime: fs.statSync(path.join(backupDir, f)).mtime
      }))
      .sort((a, b) => b.mtime - a.mtime); // Newest first
    
    // Never rotate a snapshot still referenced by an in-flight cloud upload —
    // deleting it orphans the archive in cloud_uploads (v73). Guarded: the
    // table does not exist on DBs below v73 or during early init rotation.
    const protectedPaths = new Set();
    try {
      if (db) {
        const t = db.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='cloud_uploads'");
        if (t.length && t[0].values.length) {
          const rows = db.exec(
            "SELECT local_path FROM cloud_uploads WHERE state IN ('pending','uploading')");
          if (rows.length) for (const r of rows[0].values) protectedPaths.add(String(r[0]));
        }
      }
    } catch (_) { /* keep rotating — protection is best-effort */ }

    if (files.length > maxCount) {
      const toDelete = files.slice(maxCount);
      let keptForUpload = [];
      // Protected files are preserved regardless of age — they stay outside
      // the count too, so an upload-queued snapshot never falls off the end.
      toDelete.forEach(file => {
        if (protectedPaths.has(file.path)) { keptForUpload.push(file.name); return; }
        try {
          fs.unlinkSync(file.path);
          console.log('Deleted old backup:', file.name);
        } catch (e) {
          console.warn('Failed to delete backup:', file.name, e.message);
        }
      });
      if (keptForUpload.length) {
        console.log(`Rotation kept ${keptForUpload.length} snapshot(s) pending cloud upload`);
      }
    }
  } catch (e) {
    console.warn('Backup rotation failed:', e.message);
  }
}

function cleanupTempFiles(backupDir) {
  try {
    if (!fs.existsSync(backupDir)) return;
    
    const files = fs.readdirSync(backupDir)
      .filter(f => f.endsWith('.tmp'));
    
    files.forEach(f => {
      try {
        fs.unlinkSync(path.join(backupDir, f));
        console.log('Cleaned up temp file:', f);
      } catch (e) {
        console.warn('Failed to cleanup temp file:', f);
      }
    });
  } catch (e) {
    console.warn('Temp file cleanup failed:', e.message);
  }
}

function cleanupOldRestoreBackups(dbPath, daysToKeep = 7) {
  try {
    const dbDir = path.dirname(dbPath);
    const files = fs.readdirSync(dbDir)
      .filter(f => f.startsWith(path.basename(dbPath) + '.before-restore-'));
    
    const cutoffTime = Date.now() - (daysToKeep * 24 * 60 * 60 * 1000);
    
    files.forEach(f => {
      try {
        const filePath = path.join(dbDir, f);
        const stats = fs.statSync(filePath);
        if (stats.mtimeMs < cutoffTime) {
          fs.unlinkSync(filePath);
          console.log('Deleted old restore backup:', f);
        }
      } catch (e) {
        console.warn('Failed to delete old restore backup:', f);
      }
    });
  } catch (e) {
    console.warn('Old restore backup cleanup failed:', e.message);
  }
}

function discoverBackups(dbPath) {
  // Use top-level app variable (already required at module level)
  // to avoid circular dependency issues in error handler context
  const backups = []
  const dirs = [
    path.join(app.getPath('documents'), 'SamindraBackups'),
    path.join(path.dirname(dbPath), 'backups', 'auto'),
    path.join(path.dirname(dbPath), 'backups')
  ]
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue
    try {
      const files = fs.readdirSync(dir)
        .filter(f => f.endsWith('.db'))
        .map(f => {
          const fp = path.join(dir, f)
          try {
            const stat = fs.statSync(fp)
            return {
              name: f,
              path: fp,
              size: stat.size,
              mtime: stat.mtimeMs,
              modified: stat.mtime.toLocaleString(),
              source: dir.includes('Documents') ? 'Documents' : dir.includes('auto') ? 'Auto' : 'Local'
            }
          } catch (_) {
            return null
          }
        })
        .filter(Boolean)
      backups.push(...files)
    } catch (e) {
      console.warn('discoverBackups: failed to read', dir, e.message)
    }
  }
  return backups.sort((a, b) => b.mtime - a.mtime)
}

function restoreFromBackup(backupPath, dbPath) {
  // Validate backup before restore
  // Note: isValidSQLiteDatabase now excludes schema_version from required tables
  // for backward compatibility with existing backups that don't have the new migration system
  if (!isValidSQLiteDatabase(backupPath)) {
    throw new Error('Selected backup is corrupted or invalid')
  }
  try {
    // Flush pending writes so the before-restore snapshot is complete,
    // and so reloadDb doesn't silently discard unflushed state.
    flushDbNow()
    // Preserve current database before restoring
    const beforeRestorePath = dbPath + '.before-restore-' + Date.now()
    if (fs.existsSync(dbPath)) {
      fs.copyFileSync(dbPath, beforeRestorePath)
    }
    const backupBuffer = fs.readFileSync(backupPath)
    fs.writeFileSync(dbPath, backupBuffer)
    return { success: true, beforeRestorePath }
  } catch (e) {
    throw new Error('Failed to restore backup: ' + e.message)
  }
}

function resetDatabase(dbPath) {
  try {
    if (fs.existsSync(dbPath)) {
      // Flush pending writes — the .reset- backup should hold the latest data.
      flushDbNow()
      const resetPath = dbPath + '.reset-' + Date.now()
      fs.renameSync(dbPath, resetPath)
      return { success: true, resetPath }
    }
    return { success: true, resetPath: null }
  } catch (e) {
    throw new Error('Failed to reset database: ' + e.message)
  }
}

module.exports = { initDb, getDb, closeDb, 
reloadDb, getDbFilePath, saveDb, flushDbNow, getDbPath, isValidSQLiteDatabase,      
preserveCorruptedDatabase, getFreeDiskSpace, rotateBackups,
cleanupTempFiles, cleanupOldRestoreBackups, discoverBackups,
restoreFromBackup, resetDatabase, runMigrations, getSchemaVersion, getDbHealth, createBackupMetadata,
listClients, getActiveClientKey, setActiveClientKey };
