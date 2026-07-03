const path = require('path')
const fs = require('fs')
const initSqlJs = require('sql.js')

const dbPath = path.join(
  process.env.APPDATA,
  'samindra',
  'samindra.db'
)

async function seedLiquorSizes() {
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

  // Check if already seeded
  const sizeSeededCheck = db.prepare("SELECT value FROM settings WHERE key='liquor_sizes_seeded'")
  let sizeSeeded = null
  if (sizeSeededCheck.step()) {
    sizeSeeded = sizeSeededCheck.getAsObject()
  }
  sizeSeededCheck.free()

  if (sizeSeeded?.value === 'true') {
    console.log('Liquor sizes already seeded. Nothing to do.')
    db.close()
    process.exit(0)
  }

  // Get Liquor category id
  const liquorCatCheck = db.prepare("SELECT id FROM categories WHERE name = 'Liquor'")
  let liquorCat = null
  if (liquorCatCheck.step()) {
    liquorCat = liquorCatCheck.getAsObject()
  }
  liquorCatCheck.free()

  if (!liquorCat) {
    console.error('ERROR: Liquor category not found.')
    console.error('Run seed-liquor-commission.js first.')
    db.close()
    process.exit(1)
  }

  const liquorCatId = liquorCat.id

  const liquorBrands = [
    { name: 'Royal Stag',       base90: 250, inv_name: 'Royal Stag' },
    { name: 'Imperial Blue',    base90: 220, inv_name: 'Imperial Blue' },
    { name: 'Royal Green',      base90: 260, inv_name: 'Royal Green' },
    { name: 'Royal Barrel',     base90: 320, inv_name: 'Royal Barrel' },
    { name: 'Royal Challengers',base90: 250, inv_name: 'Royal Challengers' },
    { name: 'Old Monk',         base90: 215, inv_name: 'Old Monk' },
    { name: 'McDowells',        base90: 210, inv_name: 'McDowells' },
    { name: 'After Dark',       base90: 220, inv_name: 'After Dark' },
    { name: 'Black Bacardi',    base90: 250, inv_name: 'Black Bacardi' },
    { name: 'Blenders Pride',   base90: 380, inv_name: 'Blenders Pride' },
    { name: 'Blenders Reserve', base90: 420, inv_name: 'Blenders Reserve' },
  ]

  function roundToNearest5(n) {
    return Math.round(n / 5) * 5
  }

  const sizes = [
    { suffix: '180ml', ml: 180,
      priceCalc: (b) => roundToNearest5(b * 2) },
    { suffix: '375ml', ml: 375,
      priceCalc: (b) => roundToNearest5(b * (375/90)) },
    { suffix: '750ml', ml: 750,
      priceCalc: (b) => roundToNearest5(b * (750/90)) },
  ]

  let inserted = 0
  let skipped = 0

  for (const brand of liquorBrands) {
    for (const size of sizes) {
      const itemName = `${brand.name} ${size.suffix}`
      const price = size.priceCalc(brand.base90)

      // Check if item already exists
      const existsCheck = db.prepare("SELECT id FROM menu_items WHERE name = ? AND category_id = ?")
      existsCheck.bind([itemName, liquorCatId])
      const exists = existsCheck.step()
      existsCheck.free()

      if (exists) {
        skipped++
        console.log(`Skipped (exists): ${itemName}`)
        continue
      }

      // Get inventory item ID
      const invIdCheck = db.prepare("SELECT id FROM inventory_items WHERE name = ? AND is_liquor = 1 LIMIT 1")
      invIdCheck.bind([brand.inv_name])
      let invId = null
      if (invIdCheck.step()) {
        invId = invIdCheck.getAsObject().id
      }
      invIdCheck.free()

      if (!invId) {
        console.log(`WARNING: Inventory item not found: ${brand.inv_name}, skipping ${itemName}`)
        skipped++
        continue
      }

      // Insert menu item
      const insertStmt = db.prepare(`
        INSERT INTO menu_items
        (category_id, name, price, is_available, inventory_item_id, peg_size_ml)
        VALUES (?, ?, ?, 1, ?, ?)
      `)
      insertStmt.run([liquorCatId, itemName, price, invId, size.ml])
      insertStmt.free()

      inserted++
      console.log(`Added: ${itemName} = ₹${price} (${size.ml}ml peg)`)
    }
  }

  console.log(`\nInserted: ${inserted} items`)
  console.log(`Skipped: ${skipped} items`)

  try {
    // Mark as seeded
    db.prepare(`
      INSERT OR REPLACE INTO settings (key, value, updated_at)
      VALUES (
        'liquor_sizes_seeded',
        'true',
        datetime('now','localtime')
      )
    `).run()

    console.log('\nLiquor sizes seed complete.')
    console.log('Client can edit prices via Menu Items screen.')

    // Save database
    const data = db.export()
    const buffer = Buffer.from(data)
    fs.writeFileSync(dbPath, buffer)
    console.log('Database saved successfully')

  } catch (err) {
    console.error('Seed failed:', err.message)
    db.close()
    process.exit(1)
  }

  db.close()
}

seedLiquorSizes().catch(console.error)
