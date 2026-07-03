const path = require('path')
const fs = require('fs')
const initSqlJs = require('sql.js')

const dbPath = path.join(
  process.env.APPDATA,
  'samindra',
  'samindra.db'
)

async function auditLiquor() {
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

// Check 1: Does liquor_seeded flag exist?
console.log('\n=== AUDIT STEP 1: Check liquor_seeded flag ===')
const liquorSeededCheck = db.prepare("SELECT value FROM settings WHERE key='liquor_seeded'")
let liquorSeeded = null
if (liquorSeededCheck.step()) {
  liquorSeeded = liquorSeededCheck.getAsObject()
}
liquorSeededCheck.free()
console.log('liquor_seeded flag:', liquorSeeded ? liquorSeeded.value : 'NOT FOUND')

// Check 2: Do 11 inventory_items (liquor) exist?
console.log('\n=== AUDIT STEP 2: Check inventory_items (liquor) ===')
const invCountCheck = db.prepare("SELECT COUNT(*) as count FROM inventory_items WHERE is_liquor = 1")
let invCount = null
if (invCountCheck.step()) {
  invCount = invCountCheck.getAsObject()
}
invCountCheck.free()
console.log('Liquor inventory items count:', invCount ? invCount.count : 0)

if (invCount && invCount.count > 0) {
  const invListCheck = db.prepare("SELECT id, name, category, current_stock, cost_per_unit, bottle_size_ml, commission_type, commission_value FROM inventory_items WHERE is_liquor = 1 ORDER BY name")
  const invItems = []
  while (invListCheck.step()) {
    invItems.push(invListCheck.getAsObject())
  }
  invListCheck.free()
  console.log('Liquor inventory items:')
  invItems.forEach(item => {
    console.log(`  - ${item.name} (id: ${item.id}, category: ${item.category}, stock: ${item.current_stock}, cost: ${item.cost_per_unit}, bottle: ${item.bottle_size_ml}ml, commission_type: ${item.commission_type}, commission_value: ${item.commission_value})`)
  })
}

// Check 3: Do 11 menu_items (liquor) exist?
console.log('\n=== AUDIT STEP 3: Check menu_items (liquor) ===')
const menuLiquorCatCheck = db.prepare("SELECT id FROM categories WHERE name = 'Liquor'")
let liquorCat = null
if (menuLiquorCatCheck.step()) {
  liquorCat = menuLiquorCatCheck.getAsObject()
}
menuLiquorCatCheck.free()

if (liquorCat) {
  console.log('Liquor category exists (id:', liquorCat.id, ')')
  const menuCountCheck = db.prepare("SELECT COUNT(*) as count FROM menu_items WHERE category_id = ?")
  menuCountCheck.bind([liquorCat.id])
  let menuCount = null
  if (menuCountCheck.step()) {
    menuCount = menuCountCheck.getAsObject()
  }
  menuCountCheck.free()
  console.log('Liquor menu items count:', menuCount ? menuCount.count : 0)

  if (menuCount && menuCount.count > 0) {
    const menuListCheck = db.prepare("SELECT id, name, price, peg_size_ml, inventory_item_id FROM menu_items WHERE category_id = ? ORDER BY name")
    menuListCheck.bind([liquorCat.id])
    const menuItems = []
    while (menuListCheck.step()) {
      menuItems.push(menuListCheck.getAsObject())
    }
    menuListCheck.free()
    console.log('Liquor menu items:')
    menuItems.forEach(item => {
      console.log(`  - ${item.name} (id: ${item.id}, price: ₹${item.price}, peg_size_ml: ${item.peg_size_ml}, inventory_item_id: ${item.inventory_item_id})`)
    })
  }
} else {
  console.log('Liquor category NOT FOUND in categories table')
}

// Check 4: Does commission_seeded flag exist?
console.log('\n=== AUDIT STEP 4: Check commission_seeded flag ===')
const commissionSeededCheck = db.prepare("SELECT value FROM settings WHERE key='commission_seeded'")
let commissionSeeded = null
if (commissionSeededCheck.step()) {
  commissionSeeded = commissionSeededCheck.getAsObject()
}
commissionSeededCheck.free()
console.log('commission_seeded flag:', commissionSeeded ? commissionSeeded.value : 'NOT FOUND')

db.close()
console.log('\n=== AUDIT COMPLETE ===')
}

auditLiquor().catch(console.error)
