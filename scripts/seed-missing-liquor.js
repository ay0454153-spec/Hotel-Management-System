const initSqlJs = require('sql.js');
const fs = require('fs');

async function seedMissingLiquor() {
  const SQL = await initSqlJs();
  const dbPath = 'C:\\Users\\sachR\\AppData\\Roaming\\samindra\\samindra.db';
  const fileBuffer = fs.readFileSync(dbPath);
  const db = new SQL.Database(fileBuffer);

  // Get existing inventory items to avoid duplicates
  const existingStmt = db.prepare('SELECT name FROM inventory_items');
  const existingItems = new Set();
  while(existingStmt.step()) {
    existingItems.add(existingStmt.getAsObject().name.toLowerCase());
  }
  existingStmt.free();

  console.log('Existing items:', existingItems.size);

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

    // RUM (Black Bacardi and Old Monk already exist)
    { name: 'Mcdowells', category: 'Rum', bottle_size_ml: 750, cost_per_unit: 350, commission_value: 80 },
    { name: 'X5', category: 'Rum', bottle_size_ml: 750, cost_per_unit: 420, commission_value: 100 },
    { name: 'S. RUM', category: 'Rum', bottle_size_ml: 750, cost_per_unit: 380, commission_value: 90 },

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

    // WHISKY (After Dark, Blenders Pride, Blenders Reserve, Imperial Blue, McDowells, Royal Barrel, Royal Challengers, Royal Green, Royal Stag already exist)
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
    { name: 'Magic moments plain', category: 'Whisky', bottle_size_ml: 750, cost_per_unit: 460, commission_value: 100 },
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

    // WINE
    { name: 'Khatakhat', category: 'Wine', bottle_size_ml: 750, cost_per_unit: 380, commission_value: 80 },
    { name: 'Let\'s go', category: 'Wine', bottle_size_ml: 750, cost_per_unit: 420, commission_value: 90 },
    { name: 'Red wine', category: 'Wine', bottle_size_ml: 750, cost_per_unit: 450, commission_value: 100 },
    { name: 'Rose wine', category: 'Wine', bottle_size_ml: 750, cost_per_unit: 480, commission_value: 110 },
    { name: 'Stylman', category: 'Wine', bottle_size_ml: 750, cost_per_unit: 520, commission_value: 120 },
    { name: 'Zipp', category: 'Wine', bottle_size_ml: 750, cost_per_unit: 400, commission_value: 90 },

    // XCL RUM
    { name: 'XCL rum', category: 'Rum', bottle_size_ml: 750, cost_per_unit: 850, commission_value: 180 },
  ];

  // Insert missing items
  let addedCount = 0;
  let skippedCount = 0;

  const insertStmt = db.prepare(`
    INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, min_stock_level, cost_per_unit, is_liquor, bottle_size_ml, commission_type, commission_value)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const item of missingLiquor) {
    const normalizedName = item.name.toLowerCase();
    if (existingItems.has(normalizedName)) {
      console.log(`Skipping (already exists): ${item.name}`);
      skippedCount++;
      continue;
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
    ]);

    console.log(`Added: ${item.name} (${item.category})`);
    addedCount++;
  }

  insertStmt.free();

  // Save database
  const data = db.export();
  const buffer = Buffer.from(data);
  fs.writeFileSync(dbPath, buffer);
  db.close();

  console.log(`\n=== SUMMARY ===`);
  console.log(`Added: ${addedCount} items`);
  console.log(`Skipped: ${skippedCount} items (already exist)`);
  console.log(`Total processed: ${missingLiquor.length} items`);
}

seedMissingLiquor().catch(console.error);
