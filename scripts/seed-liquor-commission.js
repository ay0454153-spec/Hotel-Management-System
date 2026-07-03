const path = require('path')
const fs = require('fs')
const initSqlJs = require('sql.js')

const dbPath = path.join(
  process.env.APPDATA,
  'samindra',
  'samindra.db'
)

async function seedLiquorCommission() {
  console.log('Database path:', dbPath)

  let db
  try {
    const SQL = await initSqlJs()
    if (fs.existsSync(dbPath)) {
      const dbBuffer = fs.readFileSync(dbPath)
      db = new SQL.Database(dbBuffer)
      console.log('Database opened successfully')
    } else {
      console.error('Database not found at:', dbPath)
      process.exit(1)
    }
  } catch (err) {
    console.error('Failed to open database:', err.message)
    process.exit(1)
  }

  // Check if commission already seeded
  const commissionSeededCheck = db.prepare("SELECT value FROM settings WHERE key='commission_seeded'")
  let commissionSeeded = null
  if (commissionSeededCheck.step()) {
    commissionSeeded = commissionSeededCheck.getAsObject()
  }
  commissionSeededCheck.free()

  if (commissionSeeded?.value === 'true') {
    console.log('Commission data already seeded. Nothing to do.')
    db.close()
    process.exit(0)
  }

  console.log('Seeding liquor inventory and menu data with commission structure...')

  // Liquor brands with commission data
  // Cost price = 0 (client will fill tomorrow)
  // Commission type = fixed (flat rupee per bottle)
  // Commission value = 0 (client will fill tomorrow)
  // Selling prices given by client are for 90ml peg
  const liquorData = [
    {
      name: 'Royal Stag',
      category: 'Whisky',
      bottle_size_ml: 750,
      cost_per_unit: 0,
      commission_type: 'fixed',
      commission_value: 0,
      min_stock_level: 2,
      selling_price_90ml: 250
    },
    {
      name: 'Imperial Blue',
      category: 'Whisky',
      bottle_size_ml: 750,
      cost_per_unit: 0,
      commission_type: 'fixed',
      commission_value: 0,
      min_stock_level: 2,
      selling_price_90ml: 220
    },
    {
      name: 'Royal Green',
      category: 'Whisky',
      bottle_size_ml: 750,
      cost_per_unit: 0,
      commission_type: 'fixed',
      commission_value: 0,
      min_stock_level: 2,
      selling_price_90ml: 260
    },
    {
      name: 'Royal Barrel',
      category: 'Whisky',
      bottle_size_ml: 750,
      cost_per_unit: 0,
      commission_type: 'fixed',
      commission_value: 0,
      min_stock_level: 2,
      selling_price_90ml: 320
    },
    {
      name: 'Royal Challengers',
      category: 'Whisky',
      bottle_size_ml: 750,
      cost_per_unit: 0,
      commission_type: 'fixed',
      commission_value: 0,
      min_stock_level: 2,
      selling_price_90ml: 250
    },
    {
      name: 'Old Monk',
      category: 'Rum',
      bottle_size_ml: 750,
      cost_per_unit: 0,
      commission_type: 'fixed',
      commission_value: 0,
      min_stock_level: 2,
      selling_price_90ml: 215
    },
    {
      name: 'McDowells',
      category: 'Whisky',
      bottle_size_ml: 750,
      cost_per_unit: 0,
      commission_type: 'fixed',
      commission_value: 0,
      min_stock_level: 2,
      selling_price_90ml: 210
    },
    {
      name: 'After Dark',
      category: 'Whisky',
      bottle_size_ml: 750,
      cost_per_unit: 0,
      commission_type: 'fixed',
      commission_value: 0,
      min_stock_level: 2,
      selling_price_90ml: 220
    },
    {
      name: 'Black Bacardi',
      category: 'Rum',
      bottle_size_ml: 750,
      cost_per_unit: 0,
      commission_type: 'fixed',
      commission_value: 0,
      min_stock_level: 2,
      selling_price_90ml: 250
    },
    {
      name: 'Blenders Pride',
      category: 'Whisky',
      bottle_size_ml: 750,
      cost_per_unit: 0,
      commission_type: 'fixed',
      commission_value: 0,
      min_stock_level: 2,
      selling_price_90ml: 380
    },
    {
      name: 'Blenders Reserve',
      category: 'Whisky',
      bottle_size_ml: 750,
      cost_per_unit: 0,
      commission_type: 'fixed',
      commission_value: 0,
      min_stock_level: 2,
      selling_price_90ml: 420
    },
  ]

  // Store master data in settings
  db.prepare(`
    INSERT OR REPLACE INTO settings (key, value, updated_at)
    VALUES (
      'liquor_master_data',
      ?,
      datetime('now','localtime')
    )
  `).run(JSON.stringify(liquorData))
  console.log('Stored liquor master data in settings table')

  // Create Liquor category if it doesn't exist
  const liquorCatCheck = db.prepare("SELECT id FROM categories WHERE name = 'Liquor'")
  let liquorCatId = null
  if (liquorCatCheck.step()) {
    liquorCatId = liquorCatCheck.getAsObject().id
    console.log('Liquor category already exists (id:', liquorCatId, ')')
  } else {
    db.prepare("INSERT INTO categories (name, icon, sort_order) VALUES ('Liquor', '🍷', 3)").run()
    const newCatCheck = db.prepare("SELECT id FROM categories WHERE name = 'Liquor'")
    if (newCatCheck.step()) {
      liquorCatId = newCatCheck.getAsObject().id
    }
    newCatCheck.free()
    console.log('Created Liquor category (id:', liquorCatId, ')')
  }
  liquorCatCheck.free()

  if (!liquorCatId) {
    console.error('Failed to get or create Liquor category')
    process.exit(1)
  }

  let invInserted = 0
  let menuInserted = 0

  for (const brand of liquorData) {
    // Insert inventory item
    const invStmt = db.prepare(`
      INSERT INTO inventory_items 
      (name, category, current_stock, unit, min_stock_level, cost_per_unit, is_liquor, bottle_size_ml, commission_type, commission_value)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    try {
      invStmt.run([
        brand.name,
        brand.category,
        0, // current_stock
        'Bottles',
        brand.min_stock_level,
        brand.cost_per_unit,
        1, // is_liquor
        brand.bottle_size_ml,
        brand.commission_type,
        brand.commission_value
      ])
      invInserted++
      console.log(`Inserted inventory: ${brand.name}`)
    } catch (e) {
      console.log(`WARNING: inventory item may already exist: ${brand.name} - ${e.message}`)
    }
    invStmt.free()

    // Get the inventory item ID
    const invIdCheck = db.prepare("SELECT id FROM inventory_items WHERE name = ? AND is_liquor = 1")
    invIdCheck.bind([brand.name])
    let invId = null
    if (invIdCheck.step()) {
      invId = invIdCheck.getAsObject().id
    }
    invIdCheck.free()

    if (invId) {
      // Insert menu item linked to inventory
      const menuItemName = `${brand.name} 90ml`
      const menuStmt = db.prepare(`
        INSERT INTO menu_items 
        (category_id, name, description, price, is_available, inventory_item_id, peg_size_ml)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      try {
        menuStmt.run([
          liquorCatId,
          menuItemName,
          '',
          brand.selling_price_90ml,
          1, // is_available
          invId,
          90 // peg_size_ml
        ])
        menuInserted++
        console.log(`Inserted menu item: ${menuItemName} (₹${brand.selling_price_90ml})`)
      } catch (e) {
        console.log(`WARNING: menu item may already exist: ${menuItemName} - ${e.message}`)
      }
      menuStmt.free()
    }
  }

  console.log(`\nInventory items inserted: ${invInserted}/11`)
  console.log(`Menu items inserted: ${menuInserted}/11`)

  try {
    // Mark commission as seeded
    db.prepare(`
      INSERT OR REPLACE INTO settings (key, value, updated_at)
      VALUES (
        'commission_seeded',
        'true',
        datetime('now','localtime')
      )
    `).run()

    console.log('\nCommission seed complete.')
    console.log('Client can now update cost_per_unit and')
    console.log('commission_value via Bar Stock screen tomorrow.')
    console.log('\nMaster data is stored in settings table')
    console.log('under key: liquor_master_data')

    // Save database
    const data = db.export()
    const buffer = Buffer.from(data)
    fs.writeFileSync(dbPath, buffer)
    console.log('Database saved successfully')

  } catch (err) {
    console.error('Seed failed:', err.message)
    process.exit(1)
  }

  db.close()
}

seedLiquorCommission().catch(console.error)
