// scripts/client-data-import.js
// HOTEL DEEPALI client data import — runs the app's own migration chain,
// then imports raw materials + food recipes using the same logic as
// electron/ipc/import.js commit handlers. Liquor data stays untouched.
//
// Usage:
//   node scripts/client-data-import.js          -> dry run (no writes)
//   node scripts/client-data-import.js --apply  -> writes to samindra.db
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { runMigrations } = require('../database/db');
const { parseRawMaterialFile, parseRecipeFile } = require('../electron/utils/clientImportParser');

const DB_PATH = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'samindra.db');
const D = 'C:/Users/sachR/Downloads/';
const RM_FILE = D + 'RawMaterial_Report_2026_09_16_04_28_06.xlsx';
const RC_FILE = D + 'Recipe_Report_2026_09_16_04_28_17.xls';
const APPLY = process.argv.includes('--apply');

const norm = (s) => String(s || '').trim().toLowerCase();

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  const db = new SQL.Database(fs.readFileSync(DB_PATH));
  const all = (s, p) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };
  const one = (s, p) => { const v = all(s, p); return v.length ? v[0] : null; };
  const scalar = (s, p) => { const r = one(s, p); return r ? r[0] : null; };
  const report = { steps: [] };
  const step = (name, data) => { report.steps.push({ name, ...data }); console.log(`\n== ${name} ==`); Object.entries(data).forEach(([k, v]) => console.log(`   ${k}: ${Array.isArray(v) ? v.length : v}`)); };

  // ---------- Phase 1: migrations ----------
  const preVersion = scalar('SELECT MAX(version) FROM schema_version');
  if (APPLY) runMigrations(db);
  const postVersion = scalar('SELECT MAX(version) FROM schema_version');
  step('migrations', { from: preVersion, to: APPLY ? postVersion : '(dry-run, unchanged)', recipes_table: scalar("SELECT COUNT(*) FROM sqlite_master WHERE name='recipes'"), unit_cols: all("SELECT name FROM pragma_table_info('inventory_items') WHERE name IN ('purchase_unit','consumption_unit','conversion_qty')").length });

  // ---------- Phase 2a: raw materials ----------
  const rm = parseRawMaterialFile(RM_FILE);
  let rmInserted = 0, rmUpdated = 0, rmSkipped = 0;
  const seen = new Set();
  if (APPLY) db.run('BEGIN');
  for (const it of rm.items) {
    const key = norm(it.name);
    if (seen.has(key)) { rmSkipped++; continue; }
    seen.add(key);
    const existing = one('SELECT id FROM inventory_items WHERE lower(name) = ?', [key]);
    if (APPLY) {
      if (existing) {
        db.run(`UPDATE inventory_items SET purchase_unit=?, consumption_unit=?, conversion_qty=?,
                  cost_per_unit=?, min_stock_level=?, category=?, is_liquor=?,
                  barcode=COALESCE(?, barcode), updated_at=datetime('now','localtime') WHERE id=?`,
          [it.purchase_unit, it.consumption_unit, it.conversion_qty, it.purchase_price,
           it.min_stock_level, it.category || 'General', it.is_liquor, it.barcode, existing.id]);
        rmUpdated++;
      } else {
        db.run(`INSERT INTO inventory_items (name, category, unit, current_stock, store_stock, counter_stock,
                  min_stock_level, cost_per_unit, is_liquor, barcode, purchase_unit, consumption_unit, conversion_qty)
                VALUES (?, ?, ?, 0, 0, 0, ?, ?, ?, ?, ?, ?, ?)`,
          [it.name, it.category || 'General', it.consumption_unit || 'units', it.min_stock_level,
           it.purchase_price, it.is_liquor, it.barcode, it.purchase_unit, it.consumption_unit, it.conversion_qty]);
        rmInserted++;
      }
    } else { existing ? rmUpdated++ : rmInserted++; }
  }
  if (APPLY) db.run('COMMIT');
  step('raw materials', { parsed: rm.count, inserted: rmInserted, updated: rmUpdated, skipped_dupes: rmSkipped });

  // ---------- Phase 2b: food recipes only ----------
  const rc = parseRecipeFile(RC_FILE);
  // Inventory lookup: DB rows (post-import in --apply) + parsed RM items
  // (so dry-run classification matches what --apply will see).
  const invLiquor = {};
  rm.items.forEach(it => { invLiquor[norm(it.name)] = { id: null, is_liquor: it.is_liquor }; });
  all('SELECT id, name, is_liquor FROM inventory_items').forEach(r => { invLiquor[norm(r[1])] = { id: r[0], is_liquor: r[2] }; });

  let menuCreated = 0, recipesUpserted = 0, ingredientsWritten = 0, unmatchedIng = 0;
  const skippedLiquorItems = [], unmatchedIngNames = new Set(), createdMenuNames = [];
  if (APPLY) db.run('BEGIN');
  for (const it of rc.items) {
    // classify: liquor item if ANY ingredient maps to a liquor inventory item
    const isLiquorItem = it.ingredients.some(ing => invLiquor[norm(ing.raw_material)]?.is_liquor === 1);
    if (isLiquorItem) { skippedLiquorItems.push(it.name); continue; }

    let menuId = null;
    const menuMatch = one('SELECT id FROM menu_items WHERE lower(name) = ?', [norm(it.name)]);
    if (menuMatch) menuId = menuMatch[0];
    if (!menuId) {
      if (APPLY) {
        db.run(`INSERT INTO menu_items (name, price, category_id, is_available, external_id, import_source)
                VALUES (?, 0, NULL, 1, ?, 'recipe_import')`, [it.name, it.external_id || null]);
        menuId = scalar('SELECT last_insert_rowid()');
      }
      menuCreated++; createdMenuNames.push(it.name);
    }
    if (!menuId && !APPLY) {
      // dry-run: count recipe + ingredients without writing
      recipesUpserted++;
      it.ingredients.forEach(ing => { if (!invLiquor[norm(ing.raw_material)]) { unmatchedIng++; unmatchedIngNames.add(ing.raw_material); } ingredientsWritten++; });
      continue;
    }

    if (APPLY) {
      const existing = one('SELECT id FROM recipes WHERE menu_item_id = ?', [menuId]);
      let recipeId;
      if (existing) {
        recipeId = existing[0];
        db.run("UPDATE recipes SET name=?, source='recipe_import', source_item_id=?, is_active=1, updated_at=datetime('now','localtime') WHERE id=?",
          [it.name, it.external_id || null, recipeId]);
        db.run('DELETE FROM recipe_ingredients WHERE recipe_id = ?', [recipeId]);
      } else {
        db.run('INSERT INTO recipes (menu_item_id, name, source, source_item_id) VALUES (?, ?, ?, ?)',
          [menuId, it.name, 'recipe_import', it.external_id || null]);
        recipeId = scalar('SELECT last_insert_rowid()');
      }
      recipesUpserted++;
      it.ingredients.forEach((ing, i) => {
        const inv = invLiquor[norm(ing.raw_material)];
        if (!inv) { unmatchedIng++; unmatchedIngNames.add(ing.raw_material); }
        db.run('INSERT INTO recipe_ingredients (recipe_id, inventory_item_id, quantity, unit, source_name, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
          [recipeId, inv ? inv.id : null, Number(ing.quantity) || 0, ing.unit || '', ing.raw_material || '', i]);
        ingredientsWritten++;
      });
    } else {
      recipesUpserted++;
      it.ingredients.forEach(ing => { if (!invLiquor[norm(ing.raw_material)]) { unmatchedIng++; unmatchedIngNames.add(ing.raw_material); } ingredientsWritten++; });
    }
  }
  if (APPLY) db.run('COMMIT');
  step('recipes (food only)', { parsed_items: rc.count, liquor_items_skipped: skippedLiquorItems.length, menu_created: menuCreated, recipes_upserted: recipesUpserted, ingredients_written: ingredientsWritten, unmatched_ingredients: unmatchedIng });

  // ---------- Phase 2c: old food cleanup + settings ----------
  const oldFoodItems = all('SELECT id, name FROM menu_items WHERE category_id IN (1,2)');
  if (APPLY) {
    db.run('DELETE FROM menu_items WHERE category_id IN (1,2)');
    db.run('DELETE FROM categories WHERE id IN (1,2)');
    db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('restaurant_name', 'HOTEL DEEPALI')");
  }
  step('old food cleanup', { deleted_items: oldFoodItems.length, names: oldFoodItems.map(r => r[1]).slice(0, 10), restaurant_name: 'HOTEL DEEPALI' });

  // ---------- Verify ----------
  const verify = {
    categories: scalar('SELECT COUNT(*) FROM categories'),
    menu_items: scalar('SELECT COUNT(*) FROM menu_items'),
    menu_liquor: scalar('SELECT COUNT(*) FROM menu_items WHERE is_liquor=1'),
    inventory_items: scalar('SELECT COUNT(*) FROM inventory_items'),
    inv_liquor: scalar('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1'),
    recipes: APPLY ? scalar('SELECT COUNT(*) FROM recipes') : '(n/a)',
    recipe_ingredients: APPLY ? scalar('SELECT COUNT(*) FROM recipe_ingredients') : '(n/a)',
    bills_unchanged: scalar('SELECT COUNT(*) FROM bills'),
    orders_unchanged: scalar('SELECT COUNT(*) FROM orders'),
  };
  step('verify', verify);

  if (unmatchedIngNames.size) console.log('\nUNMATCHED INGREDIENT NAMES:', [...unmatchedIngNames].join(' | '));
  if (createdMenuNames.length) console.log('\nMENU ITEMS CREATED @ ₹0 (flagged):', createdMenuNames.length, '—', createdMenuNames.slice(0, 20).join(' | '), createdMenuNames.length > 20 ? '…' : '');
  if (skippedLiquorItems.length) console.log('\nLIQUOR RECIPE ITEMS SKIPPED:', skippedLiquorItems.length, '—', skippedLiquorItems.slice(0, 10).join(' | '), '…');

  if (APPLY) {
    const out = db.export();
    fs.writeFileSync(DB_PATH, Buffer.from(out));
    console.log('\nDB WRITTEN:', DB_PATH);
  } else {
    console.log('\nDRY RUN — no writes. Re-run with --apply to commit.');
  }
  db.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
