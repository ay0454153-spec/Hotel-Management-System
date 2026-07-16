// database/db.js
const path = require('path');
const fs = require('fs');
const { app } = require('electron');
const initSqlJs = require('sql.js');

// Resolve schema path - simple relative require
const { SCHEMA } = require('./schema');

let db = null;
let SQL = null;

function reconcileOrderAndTableState() {
  if (!db) return;

  // A billed order is, by definition, still unpaid.
  db.run(`
    UPDATE bills
    SET paid_at = NULL
    WHERE order_id IN (
      SELECT id FROM orders WHERE status = 'billed'
    )
  `);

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
}

function getDbPath() {
  const fs = require('fs')
  const userDataPath = path.join(
    app.getPath('appData'),
    'samindra'
  )
  if (!fs.existsSync(userDataPath)) {
    fs.mkdirSync(userDataPath, { recursive: true })
  }
  return path.join(userDataPath, 'samindra.db')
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

function runAutoSeed() {
  // Only seed if menu is completely empty
  const menuCount = db.prepare(
    'SELECT COUNT(*) as c FROM menu_items'
  ).getAsObject({}).c

  const alreadySeeded = db.prepare(
    "SELECT value FROM settings WHERE key='auto_seeded'"
  ).getAsObject({})?.value

  if (menuCount > 0 || alreadySeeded === 'true') {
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
        `INSERT INTO menu_items (category_id, name, price, is_available) VALUES (${startersId}, '${name}', ${price}, 1)`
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
        `INSERT INTO menu_items (category_id, name, price, is_available) VALUES (${mainId}, '${name}', ${price}, 1)`
      )
    }

    console.log('Auto-seed: inserted 11 main course items')

    // STEP 4 — Insert liquor brands in inventory
    const liquorBrands = [
      { name: 'Royal Stag', category: 'Whisky',
        bottle_size_ml: 750, price_90ml: 250 },
      { name: 'Imperial Blue', category: 'Whisky',
        bottle_size_ml: 750, price_90ml: 220 },
      { name: 'Royal Green', category: 'Whisky',
        bottle_size_ml: 750, price_90ml: 260 },
      { name: 'Royal Barrel', category: 'Whisky',
        bottle_size_ml: 750, price_90ml: 200 },
      { name: 'Royal Challengers', category: 'Whisky',
        bottle_size_ml: 750, price_90ml: 180 },
      { name: 'Old Monk', category: 'Rum',
        bottle_size_ml: 750, price_90ml: 150 },
      { name: 'McDowells', category: 'Whisky',
        bottle_size_ml: 750, price_90ml: 170 },
      { name: 'After Dark', category: 'Whisky',
        bottle_size_ml: 750, price_90ml: 160 },
      { name: 'Black Bacardi', category: 'Rum',
        bottle_size_ml: 750, price_90ml: 200 },
      { name: 'Blenders Pride', category: 'Whisky',
        bottle_size_ml: 750, price_90ml: 350 },
      { name: 'Blenders Reserve', category: 'Whisky',
        bottle_size_ml: 750, price_90ml: 400 },
    ]

    for (const brand of liquorBrands) {
      db.run(`
        INSERT INTO inventory_items
          (name, category, current_stock, store_stock,
           counter_stock, unit, min_stock_level,
           cost_per_unit, is_liquor, bottle_size_ml,
           commission_type, commission_value)
        VALUES
          ('${brand.name}', '${brand.category}',
           0, 0, 0, 'bottles', 2, 0, 1,
           ${brand.bottle_size_ml}, 'fixed', 0)
      `)
    }

    console.log('Auto-seed: inserted 11 liquor brands')

    // STEP 5 — Insert liquor menu items (4 sizes per brand)
    // Peg sizes and price multipliers
    const pegSizes = [
      { ml: 90,  multiplier: 1.0 },
      { ml: 180, multiplier: 1.9 },
      { ml: 375, multiplier: 3.8 },
      { ml: 750, multiplier: 7.2 },
    ]

    for (const brand of liquorBrands) {
      // Get inventory item ID
      const invItem = db.prepare(
        `SELECT id FROM inventory_items WHERE name='${brand.name}' AND is_liquor=1 LIMIT 1`
      ).getAsObject({})

      if (!invItem?.id) continue

      for (const peg of pegSizes) {
        const price = Math.round(
          brand.price_90ml * peg.multiplier / 10
        ) * 10

        db.run(`
          INSERT INTO menu_items
            (category_id, name, price, is_available,
             inventory_item_id, peg_size_ml)
          VALUES
            (${liquorCatId},
             '${brand.name} ${peg.ml}ml',
             ${price}, 1,
             ${invItem.id}, ${peg.ml})
        `)
      }
    }

    console.log('Auto-seed: inserted 44 liquor menu items')

    // STEP 6 — Mark as seeded
    db.run(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('auto_seeded', 'true')"
    )
    db.run(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('menu_seeded', 'true')"
    )
    db.run(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('liquor_seeded', 'true')"
    )
    db.run(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('liquor_sizes_seeded', 'true')"
    )
    db.run(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('commission_seeded', 'true')"
    )

    // Save database
    saveDb()

    console.log('Auto-seed: complete — 3 categories, 63 menu items, 11 liquor brands')

  } catch (e) {
    console.error('Auto-seed failed:', e.message)
    // Do not throw — app should still work even if seed fails
  }
}

async function initDb() {
  const dbPath = getDbPath();
  const os = require('os');
  const logPath = path.join(os.homedir(), 'samindra-debug.log');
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
  
  log('DB: initDb started, dbPath: ' + dbPath);
  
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

  log('DB: sqlJsPath:', sqlJsWasmPath);
  log('DB: calling initSqlJs with locateFile...');
  SQL = await initSqlJs({
    locateFile: file => path.join(sqlJsWasmPath, file)
  });
  log('DB: initSqlJs completed successfully');
  
  // Load existing database or create new one
  let dbBuffer;
  if (fs.existsSync(dbPath)) {
    // Validate database before loading
    if (!isValidSQLiteDatabase(dbPath)) {
      log('DB: existing database is corrupted, preserving and creating fresh database');
      preserveCorruptedDatabase(dbPath);
      db = new SQL.Database();
    } else {
      dbBuffer = fs.readFileSync(dbPath);
      db = new SQL.Database(dbBuffer);
    }
  } else {
    db = new SQL.Database();
  }

  // Enable foreign key enforcement
  db.run('PRAGMA foreign_keys = ON');

  // Run schema only on truly empty databases (no tables)
  const tableCheckStmt = db.prepare("SELECT name FROM sqlite_master WHERE type='table' LIMIT 1");
  const hasTables = tableCheckStmt.step();
  tableCheckStmt.free();
  
  if (!hasTables) {
    log('DB: empty database, running schema');
    db.run(SCHEMA);
  } else {
    log('DB: existing database found, skipping schema');
  }

  // Migration: Add pin column to users table if not exists
  try {
    db.run("ALTER TABLE users ADD COLUMN pin TEXT");
  } catch (e) {
    // Column already exists, ignore error
  }

  // Migration: Add inventory_item_id and peg_size_ml to menu_items table
  try {
    db.run("ALTER TABLE menu_items ADD COLUMN inventory_item_id INTEGER REFERENCES inventory_items(id) ON DELETE SET NULL");
  } catch (e) {
    // Column already exists, ignore error
  }
  try {
    db.run("ALTER TABLE menu_items ADD COLUMN peg_size_ml INTEGER DEFAULT NULL");
  } catch (e) {
    // Column already exists, ignore error
  }

  // Migration: Add food/liquor split columns to bills table
  try {
    db.run("ALTER TABLE bills ADD COLUMN food_subtotal REAL NOT NULL DEFAULT 0");
  } catch (e) {
    // Column already exists, ignore error
  }
  try {
    db.run("ALTER TABLE bills ADD COLUMN liquor_subtotal REAL NOT NULL DEFAULT 0");
  } catch (e) {
    // Column already exists, ignore error
  }
  try {
    db.run("ALTER TABLE bills ADD COLUMN food_gst_percent REAL NOT NULL DEFAULT 5");
  } catch (e) {
    // Column already exists, ignore error
  }
  try {
    db.run("ALTER TABLE bills ADD COLUMN food_gst_amount REAL NOT NULL DEFAULT 0");
  } catch (e) {
    // Column already exists, ignore error
  }
  try {
    db.run("ALTER TABLE bills ADD COLUMN liquor_excise_percent REAL NOT NULL DEFAULT 0");
  } catch (e) {
    // Column already exists, ignore error
  }
  try {
    db.run("ALTER TABLE bills ADD COLUMN liquor_excise_amount REAL NOT NULL DEFAULT 0");
  } catch (e) {
    // Column already exists, ignore error
  }

  // Migration: Add commission fields to inventory_items table
  try {
    db.run("ALTER TABLE inventory_items ADD COLUMN commission_type TEXT DEFAULT 'fixed'");
  } catch (e) {
    // Column already exists, ignore error
  }
  try {
    db.run("ALTER TABLE inventory_items ADD COLUMN commission_value REAL DEFAULT 0");
  } catch (e) {
    // Column already exists, ignore error
  }

  // Migration: Add cash reconciliation columns to shifts table
  try {
    db.run("ALTER TABLE shifts ADD COLUMN expected_closing_cash REAL DEFAULT 0");
  } catch (e) {
    // Column already exists, ignore error
  }
  try {
    db.run("ALTER TABLE shifts ADD COLUMN cash_variance REAL DEFAULT 0");
  } catch (e) {
    // Column already exists, ignore error
  }
  try {
    db.run("ALTER TABLE shifts ADD COLUMN shift_notes TEXT DEFAULT ''");
  } catch (e) {
    // Column already exists, ignore error
  }

  // Migration: Add barcode column to menu_items table
  try {
    db.run("ALTER TABLE menu_items ADD COLUMN barcode TEXT DEFAULT NULL");
  } catch (e) {
    // Column already exists, ignore error
  }

  // Migration: Add barcode column to inventory_items table
  try {
    db.run("ALTER TABLE inventory_items ADD COLUMN barcode TEXT DEFAULT NULL");
  } catch (e) {
    // Column already exists, ignore error
  }

  // Migration: Add khata columns to bills table
  const billKhataColumns = [
    ['khata_customer_name', 'TEXT DEFAULT NULL'],
    ['khata_status', 'TEXT DEFAULT NULL'],
    ['collected_at', 'TEXT DEFAULT NULL'],
    ['collected_by', 'INTEGER DEFAULT NULL'],
    ['collection_method', 'TEXT DEFAULT NULL'],
  ]

  for (const [col, def] of billKhataColumns) {
    try {
      db.run(`ALTER TABLE bills ADD COLUMN ${col} ${def}`)
      console.log(`Migration: added ${col} to bills`)
    } catch (e) {
      console.log(`Migration ${col} skipped:`, e.message)
    }
  }

  // Migration: Add store_stock column to inventory_items table
  try {
    db.run('ALTER TABLE inventory_items ADD COLUMN store_stock REAL NOT NULL DEFAULT 0')
    // Migrate existing current_stock to store_stock
    db.run('UPDATE inventory_items SET store_stock = current_stock WHERE store_stock = 0')
    console.log('Migration: added store_stock to inventory_items, migrated from current_stock')
  } catch (e) {
    console.log('Migration store_stock skipped:', e.message)
  }

  // Migration: Add counter_stock column to inventory_items table
  try {
    db.run('ALTER TABLE inventory_items ADD COLUMN counter_stock REAL NOT NULL DEFAULT 0')
    console.log('Migration: added counter_stock to inventory_items')
  } catch (e) {
    console.log('Migration counter_stock skipped:', e.message)
  }

  // Migration: Add TP compliance fields to purchases table
  try {
    db.run("ALTER TABLE purchases ADD COLUMN tp_number TEXT DEFAULT ''")
    console.log('Migration: added tp_number to purchases')
  } catch (e) {
    console.log('Migration tp_number skipped:', e.message)
  }
  try {
    db.run("ALTER TABLE purchases ADD COLUMN tp_date TEXT DEFAULT ''")
    console.log('Migration: added tp_date to purchases')
  } catch (e) {
    console.log('Migration tp_date skipped:', e.message)
  }

  // Auto-restore from backup or Registry if DB is empty (fresh install)
  // Must run BEFORE any seeding to prevent seeding from blocking restore
  const userCountStmt = db.prepare('SELECT COUNT(*) as count FROM users');
  userCountStmt.step();
  const userCount = userCountStmt.getAsObject().count;
  userCountStmt.free();

  let backupFound = false

  if (userCount === 0) {
    console.log('DB: no users found - checking for backups...')

    const { app } = require('electron')
    const path = require('path')
    const fs = require('fs')

    // Priority 1: Check Documents/SamindraBackups (survives uninstall)
    const docsBackupDir = path.join(app.getPath('documents'), 'SamindraBackups')

    if (fs.existsSync(docsBackupDir)) {
      const backupFiles = fs.readdirSync(docsBackupDir)
        .filter(f => f.endsWith('.db'))
        .map(f => ({ name: f, path: path.join(docsBackupDir, f) }))
        .sort((a, b) => {
          const statA = fs.statSync(a.path)
          const statB = fs.statSync(b.path)
          return statB.mtime - statA.mtime
        })

      if (backupFiles.length > 0) {
        const latestBackup = backupFiles[0]
        console.log('DB: found backup in Documents:', latestBackup.name)
        try {
          // Validate backup before restoring
          if (!isValidSQLiteDatabase(latestBackup.path)) {
            console.log('DB: backup is corrupted, skipping:', latestBackup.name)
          } else {
            const backupBuffer = fs.readFileSync(latestBackup.path)
            const backupDb = new SQL.Database(backupBuffer)
            const backupData = backupDb.export()
            const backupBuffer2 = Buffer.from(backupData)
            fs.writeFileSync(dbPath, backupBuffer2)
            db.close()
            db = new SQL.Database(backupBuffer2)
            db.run('PRAGMA foreign_keys = ON')
            console.log('DB: restored from backup:', latestBackup.name)
            backupFound = true
          }
        } catch (e) {
          console.error('DB: failed to restore from backup:', e.message)
        }
      }
    }

    // Priority 2: Check AppData/backups/auto (auto-backups)
    if (!backupFound) {
      const autoBackupDir = path.join(path.dirname(dbPath), 'backups', 'auto')
      if (fs.existsSync(autoBackupDir)) {
        const backupFiles = fs.readdirSync(autoBackupDir)
          .filter(f => f.endsWith('.db'))
          .map(f => ({ name: f, path: path.join(autoBackupDir, f) }))
          .sort((a, b) => {
            const statA = fs.statSync(a.path)
            const statB = fs.statSync(b.path)
            return statB.mtime - statA.mtime
          })

        if (backupFiles.length > 0) {
          const latestBackup = backupFiles[0]
          console.log('DB: found auto-backup:', latestBackup.name)
          try {
            // Validate backup before restoring
            if (!isValidSQLiteDatabase(latestBackup.path)) {
              console.log('DB: auto-backup is corrupted, skipping:', latestBackup.name)
            } else {
              const backupBuffer = fs.readFileSync(latestBackup.path)
              const backupDb = new SQL.Database(backupBuffer)
              const backupData = backupDb.export()
              const backupBuffer2 = Buffer.from(backupData)
              fs.writeFileSync(dbPath, backupBuffer2)
              db.close()
              db = new SQL.Database(backupBuffer2)
              db.run('PRAGMA foreign_keys = ON')
              console.log('DB: restored from auto-backup:', latestBackup.name)
              backupFound = true
            }
          } catch (e) {
            console.error('DB: failed to restore from auto-backup:', e.message)
          }
        }
      }
    }

    // Priority 3: Check AppData/backups (manual backups)
    if (!backupFound) {
      const backupDir = path.join(path.dirname(dbPath), 'backups')
      if (fs.existsSync(backupDir)) {
        const backupFiles = fs.readdirSync(backupDir)
          .filter(f => f.endsWith('.db'))
          .map(f => ({ name: f, path: path.join(backupDir, f) }))
          .sort((a, b) => {
            const statA = fs.statSync(a.path)
            const statB = fs.statSync(b.path)
            return statB.mtime - statA.mtime
          })

        if (backupFiles.length > 0) {
          const latestBackup = backupFiles[0]
          console.log('DB: found manual backup:', latestBackup.name)
          try {
            // Validate backup before restoring
            if (!isValidSQLiteDatabase(latestBackup.path)) {
              console.log('DB: manual backup is corrupted, skipping:', latestBackup.name)
            } else {
              const backupBuffer = fs.readFileSync(latestBackup.path)
              const backupDb = new SQL.Database(backupBuffer)
              const backupData = backupDb.export()
              const backupBuffer2 = Buffer.from(backupData)
              fs.writeFileSync(dbPath, backupBuffer2)
              db.close()
              db = new SQL.Database(backupBuffer2)
              db.run('PRAGMA foreign_keys = ON')
              console.log('DB: restored from manual backup:', latestBackup.name)
              backupFound = true
            }
          } catch (e) {
            console.error('DB: failed to restore from manual backup:', e.message)
          }
        }
      }
    }

    // Priority 4: Restore from Registry settings (basic config only)
    if (!backupFound) {
      console.log('DB: no backup found - checking Registry for settings...')
      try {
        const { execSync } = require('child_process')
        const settings = {}
        const keys = [
          'RestaurantName', 'RestaurantEmail', 'RestaurantPhone', 'RestaurantGSTIN',
          'FoodGSTPercent', 'LiquorGSTPercent', 'CurrencySymbol', 'SetupComplete',
          'InstallDate'
        ]

        for (const key of keys) {
          try {
            const result = execSync(
              `reg query "HKCU\\Software\\SamindraPos" /v ${key}`,
              { encoding: 'utf8', stdio: 'pipe' }
            )
            const match = result.match(
              new RegExp(`${key}\\s+REG_SZ\\s+(.+)`)
            )
            if (match) {
              settings[key] = match[1].trim()
            }
          } catch (e) {
            // Key not found, skip
          }
        }

        if (Object.keys(settings).length > 0) {
          const keyMap = {
            'RestaurantName': 'restaurant_name',
            'RestaurantEmail': 'restaurant_email',
            'RestaurantPhone': 'restaurant_phone',
            'RestaurantGSTIN': 'restaurant_gstin',
            'FoodGSTPercent': 'food_gst_percent',
            'LiquorGSTPercent': 'liquor_gst_percent',
            'CurrencySymbol': 'currency_symbol',
            'SetupComplete': 'setup_complete',
            'InstallDate': 'install_date'
          }

          for (const [regKey, dbKey] of Object.entries(keyMap)) {
            if (settings[regKey]) {
              db.prepare(
                "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)"
              ).run(dbKey, settings[regKey])
            }
          }
          saveDb()
          console.log('DB: restored settings from Registry:', Object.keys(settings))
        }
      } catch (e) {
        console.error('DB: failed to restore from Registry:', e.message)
      }
    } else {
      console.log('DB: backup restored successfully, skipping default seeding')
    }
  }

  // Insert default settings if not present (only if no backup was restored)
  if (!backupFound) {
    console.log('DB: no backup restored, inserting default settings...')
    const settingsStmt = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
    const defaults = [
      ['restaurant_name', 'Samindra Bar & Restaurant'],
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
      ['thermal_auto_print', 'false'],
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
    ];
    
    for (const [key, value] of defaults) {
      settingsStmt.run([key, value]);
    }
    settingsStmt.free();
    console.log('DB: inserted default settings');
  }

  // Seed default 10 tables if none exist (only if no backup was restored)
  if (!backupFound) {
    console.log('DB: no backup restored, seeding default tables...')
    try {
      const tableCountStmt = db.prepare("SELECT COUNT(*) as count FROM tables");
      let countResult = null;
      if (tableCountStmt.step()) {
        countResult = tableCountStmt.getAsObject();
      }
      tableCountStmt.free();
      
      if (!countResult || countResult.count === 0) {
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
      }
    } catch (e) {
      console.error('DB: error seeding default tables:', e);
    }
  }

  // Auto-seed on first launch if DB is empty (only after backup restore attempt)
  runAutoSeed()

  reconcileOrderAndTableState()

  // Save database to file
  saveDb();
  
  console.log('DB initialized at:', dbPath);
  return db;
}

function saveDb() {
  if (db) {
    const dbPath = getDbPath();
    const data = db.export();
    const buffer = Buffer.from(data);
    
    // Atomic write: write to temp file first, then rename
    const tempPath = `${dbPath}.tmp`;
    fs.writeFileSync(tempPath, buffer);
    fs.renameSync(tempPath, dbPath);
  }
}

function closeDb() {
  if (db) {
    saveDb();
    db.close();
    db = null;
  }
}

function reloadDb() {
  if (db) {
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

function getDbFilePath() {
  return getDbPath();
}

module.exports = { initDb, getDb, closeDb, reloadDb, getDbFilePath, saveDb, getDbPath, isValidSQLiteDatabase, preserveCorruptedDatabase };
