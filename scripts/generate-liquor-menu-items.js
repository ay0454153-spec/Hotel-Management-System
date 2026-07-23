const initSqlJs = require('sql.js');
const fs = require('fs');

// Pricing calculation (copied from electron/utils/pricing.js)
function calculateSellingPrice(costPerUnit, bottleSize, pegSizeMl, commissionType, commissionValue) {
  const costPerMl = costPerUnit / bottleSize;
  const pegCost = costPerMl * pegSizeMl;
  let sellingPrice;
  if (commissionType === 'percent') {
    sellingPrice = pegCost * (1 + commissionValue / 100);
  } else {
    const commissionPerMl = commissionValue / bottleSize;
    const pegCommission = commissionPerMl * pegSizeMl;
    sellingPrice = pegCost + pegCommission;
  }
  return Math.round(sellingPrice);
}

async function generateLiquorMenuItems() {
  const SQL = await initSqlJs();
  const dbPath = 'C:\\Users\\sachR\\AppData\\Roaming\\samindra\\samindra.db';
  const fileBuffer = fs.readFileSync(dbPath);
  const db = new SQL.Database(fileBuffer);

  // Get Liquor category ID
  const liquorCatStmt = db.prepare("SELECT id FROM categories WHERE name='Liquor'");
  liquorCatStmt.step();
  const liquorCat = liquorCatStmt.getAsObject();
  liquorCatStmt.free();

  if (!liquorCat || !liquorCat.id) {
    console.error('Liquor category not found!');
    db.close();
    return;
  }

  console.log(`Liquor category ID: ${liquorCat.id}`);

  // Get all liquor inventory items
  const invStmt = db.prepare('SELECT * FROM inventory_items WHERE is_liquor=1 ORDER BY category, name');
  const liquorItems = [];
  while(invStmt.step()) {
    liquorItems.push(invStmt.getAsObject());
  }
  invStmt.free();

  console.log(`Found ${liquorItems.length} liquor inventory items`);

  // Get existing menu items to avoid duplicates
  const existingMenuStmt = db.prepare('SELECT name, peg_size_ml FROM menu_items WHERE inventory_item_id IS NOT NULL');
  const existingMenuItems = new Set();
  while(existingMenuStmt.step()) {
    const item = existingMenuStmt.getAsObject();
    existingMenuItems.add(`${item.name.toLowerCase()}-${item.peg_size_ml}`);
  }
  existingMenuStmt.free();

  console.log(`Existing menu items: ${existingMenuItems.size}`);

  // Define peg sizes per category
  const pegSizesByCategory = {
    'Beer': [330, 500, 650, 1000],
    'Gin': [60, 90, 180, 375, 750],
    'Rum': [60, 90, 180, 375, 750],
    'Vodka': [60, 90, 180, 375, 750],
    'Whisky': [60, 90, 180, 375, 750],
    'Wine': [180, 375, 750],
    'Brandy': [60, 90, 180, 375, 750],
  };

  let addedCount = 0;
  let skippedCount = 0;

  const insertStmt = db.prepare(`
    INSERT INTO menu_items (category_id, name, description, price, is_available, inventory_item_id, peg_size_ml, barcode)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const item of liquorItems) {
    const pegSizes = pegSizesByCategory[item.category] || [60, 90, 180, 375, 750];

    for (const pegSize of pegSizes) {
      const menuName = `${item.name} ${pegSize}ml`;
      const menuKey = `${menuName.toLowerCase()}-${pegSize}`;

      if (existingMenuItems.has(menuKey)) {
        console.log(`Skipping (already exists): ${menuName}`);
        skippedCount++;
        continue;
      }

      // Calculate price
      const price = calculateSellingPrice(
        item.cost_per_unit,
        item.bottle_size_ml,
        pegSize,
        item.commission_type,
        item.commission_value
      );

      insertStmt.run([
        liquorCat.id,
        menuName,
        '',
        price,
        1, // is_available
        item.id,
        pegSize,
        null // barcode
      ]);

      console.log(`Added: ${menuName} - ₹${price}`);
      addedCount++;
    }
  }

  insertStmt.free();

  // Save database
  const data = db.export();
  const buffer = Buffer.from(data);
  fs.writeFileSync(dbPath, buffer);
  db.close();

  console.log(`\n=== SUMMARY ===`);
  console.log(`Added: ${addedCount} menu items`);
  console.log(`Skipped: ${skippedCount} menu items (already exist)`);
  console.log(`Total liquor inventory items: ${liquorItems.length}`);
}

generateLiquorMenuItems().catch(console.error);
