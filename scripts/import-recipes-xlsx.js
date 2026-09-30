// import-recipes-xlsx.js — import menu + raw materials + recipes from a
// POS-export xlsx set into a HotelBarDost sqlite db.
//
//   node scripts/import-recipes-xlsx.js                 # dry-run vs live db
//   node scripts/import-recipes-xlsx.js --apply         # write to live db
//   node scripts/import-recipes-xlsx.js --db X.db --apply
//
// Matching is name-normalized (case/punct/space-insensitive). Missing menu
// items are created (from the menu file's category+price), missing raw
// materials are created as non-liquor inventory, liquor recipe rows become
// bottle-links (inventory_item_id + peg_size_ml) instead of recipes.
const initSqlJs = require('sql.js');
const XLSX = require('xlsx');
const fs = require('fs');
const path = require('path');
const { runMigrations } = require('../database/db.js');
const { RecipeService } = require('../services/stock/RecipeService.js');

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const dbIdx = args.indexOf('--db');
const DB_PATH = dbIdx >= 0 ? args[dbIdx + 1] : path.join(process.env.APPDATA, 'samindra', 'samindra.db');
const MENU_X = 'C:/Users/sachR/Downloads/Restaurant_Menu.xlsx';
const MATS_X = 'C:/Users/sachR/Downloads/RawMaterial_Report_2026_09_16_04_28_06.xlsx';
const REC_X = 'C:/Users/sachR/Downloads/Recipe_Report_2026_09_16_04_28_17.xls';

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// "60 ml" | "(180 Ml)" | "750Ml" → ml number for peg parsing
const mlIn = (s) => { const m = String(s || '').match(/(\d+)\s*ml/i); return m ? Number(m[1]) : null; };

const CANON = { gm: 'GM', g: 'GM', kg: 'KG', ml: 'ML', l: 'L', ltr: 'L', litre: 'L',
  piece: 'PCS', pc: 'PCS', pic: 'PCS', nos: 'PCS', nag: 'PCS',
  bottel: 'BOTTLE', bottal: 'BOTTLE', bottle: 'BOTTLE', btl: 'BOTTLE' };
const canonU = (u) => CANON[String(u || '').trim().toLowerCase()] || String(u || '').trim().toUpperCase();

(async () => {
  // ---------- load reports ----------
  const sheet = (f) => XLSX.utils.sheet_to_json(XLSX.readFile(f).Sheets[XLSX.readFile(f).SheetNames[0]], { header: 1, defval: '' });

  const menuRows = sheet(MENU_X);
  const menuFile = new Map(); // normName -> {cat,name,price}
  for (let i = 1; i < menuRows.length; i++) {
    const r = menuRows[i];
    if (!r[1]) continue;
    menuFile.set(norm(r[1]), { cat: String(r[0] || '').trim(), name: String(r[1]).trim(), price: Number(r[2]) || 0 });
  }

  const matRows = sheet(MATS_X);
  const matFile = new Map(); // normName -> material record
  for (let i = 5; i < matRows.length; i++) {
    const r = matRows[i];
    if (!r[0]) continue;
    matFile.set(norm(r[0]), {
      name: String(r[0]).trim(), purchaseUnit: canonU(r[1]), convQty: Number(r[2]) || null,
      consUnit: canonU(r[3]), price: Number(r[4]) || 0, category: String(r[14] || '').trim(),
    });
  }

  const recRows = sheet(REC_X);
  const recipes = []; // {name, ing:[{rm,qty,unit}]}
  for (let i = 5; i < recRows.length; i++) {
    const r = recRows[i];
    if (!r[1]) continue;
    const ing = [];
    for (let c = 6; c < r.length; c += 4) {
      const rm = String(r[c] || '').trim();
      if (!rm) break;
      ing.push({ rm, qty: Number(r[c + 1]) || 0, unit: canonU(r[c + 2]) });
    }
    recipes.push({ name: String(r[1]).trim(), status: String(r[5] || ''), ing });
  }

  // ---------- load db ----------
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DB_PATH));
  db.exec('PRAGMA foreign_keys=ON');
  runMigrations(db);
  const svc = new RecipeService(db);
  const all = (s, p = []) => {
    const r = db.exec(s, p);
    if (!r.length) return [];
    return r[0].values.map(v => Object.fromEntries(r[0].columns.map((c, i) => [c, v[i]])));
  };
  const one = (s, p = []) => all(s, p)[0];

  const menuByName = new Map(all('SELECT id,name,is_liquor,inventory_item_id,peg_size_ml FROM menu_items').map(m => [norm(m.name), m]));
  const invByName = new Map(all('SELECT id,name,is_liquor,bottle_size_ml FROM inventory_items').map(m => [norm(m.name), m]));
  const catByName = new Map(all('SELECT id,name,item_type FROM categories').map(c => [norm(c.name), c]));

  const stats = { items: 0, createdItems: 0, createdMats: 0, recipes: 0, ingLinked: 0,
    bottleLinks: 0, skippedRows: 0 };
  const unmatchedItems = [], unmatchedMats = [], conflicts = [];

  const ensureCategory = (name) => {
    const k = norm(name);
    if (catByName.has(k)) return catByName.get(k).id;
    db.run('INSERT INTO categories (name, item_type) VALUES (?, ?)', [name, 'kitchen']);
    const id = one('SELECT last_insert_rowid() AS id').id;
    catByName.set(k, { id, name, item_type: 'kitchen' });
    return id;
  };

  const ensureMaterial = (rmName) => {
    const k = norm(rmName);
    if (invByName.has(k)) return invByName.get(k);
    const m = matFile.get(k);
    if (!m) { unmatchedMats.push(rmName); return null; }
    db.run(`INSERT INTO inventory_items (name, category, current_stock, store_stock, unit,
      cost_per_unit, is_liquor, purchase_unit, consumption_unit, conversion_qty)
      VALUES (?, ?, 0, 0, ?, ?, 0, ?, ?, ?)`,
      [m.name, m.category || 'Food', m.consUnit, m.convQty ? m.price / m.convQty : m.price,
       m.purchaseUnit, m.consUnit, m.convQty]);
    const id = one('SELECT last_insert_rowid() AS id').id;
    invByName.set(k, { id, name: m.name, is_liquor: 0 });
    stats.createdMats++;
    return { id, name: m.name, is_liquor: 0 };
  };

  const ensureMenuItem = (name) => {
    const k = norm(name);
    if (menuByName.has(k)) return menuByName.get(k);
    const mf = menuFile.get(k);
    if (!mf) return null;
    const catId = mf.cat ? ensureCategory(mf.cat) : null;
    db.run('INSERT INTO menu_items (category_id, name, description, price, is_available, is_liquor, import_source) VALUES (?, ?, ?, ?, 1, 0, ?)',
      [catId, mf.name, '', mf.price, 'recipe-xlsx']);
    const id = one('SELECT last_insert_rowid() AS id').id;
    const it = { id, name: mf.name, is_liquor: 0 };
    menuByName.set(k, it);
    stats.createdItems++;
    return it;
  };

  // ---------- walk recipe rows ----------
  for (const r of recipes) {
    if (!r.ing.length) { stats.skippedRows++; continue; }
    const item = ensureMenuItem(r.name);
    if (!item) { unmatchedItems.push(r.name); continue; }
    stats.items++;

    // Liquor row → bottle-link, not a kitchen recipe.
    if (item.is_liquor) {
      if (r.ing.length === 1) {
        const mat = invByName.get(norm(r.ing[0].rm)) || ensureMaterial(r.ing[0].rm);
        if (mat && mat.is_liquor) {
          const peg = r.ing[0].unit === 'ML' ? r.ing[0].qty : mlIn(r.name);
          const bsz = Number(mat.bottle_size_ml) || 0;
          if (item.inventory_item_id && item.inventory_item_id !== mat.id) {
            conflicts.push(`${item.name}: already linked to inv#${item.inventory_item_id}, xlsx wants #${mat.id} (${mat.name}) — left as-is`);
          } else if (peg && bsz && peg > bsz) {
            conflicts.push(`${item.name}: peg ${peg}ml > bottle ${bsz}ml (${mat.name}) — skipped`);
          } else {
            db.run('UPDATE menu_items SET inventory_item_id=?, peg_size_ml=? WHERE id=?', [mat.id, peg, item.id]);
            stats.bottleLinks++;
          }
        }
      }
      continue;
    }

    const ingredients = [];
    let bad = false;
    for (const i of r.ing) {
      const mat = invByName.get(norm(i.rm)) || ensureMaterial(i.rm);
      if (!mat) { bad = true; continue; }
      ingredients.push({ inventory_item_id: mat.id, quantity: i.qty, unit: i.unit, source_name: i.rm });
      stats.ingLinked++;
    }
    if (bad) continue; // partial recipe worse than none — item shows Needs review via 0 rows
    svc.upsertRecipe(item.id, { name: r.name, source: 'recipe-xlsx', ingredients });
    stats.recipes++;
  }

  // ---------- report ----------
  console.log(`\n=== ${APPLY ? 'APPLIED' : 'DRY-RUN'} → ${DB_PATH}`);
  console.log(`recipe rows: ${recipes.length} | menu items resolved: ${stats.items} | recipes written: ${stats.recipes}`);
  console.log(`ingredients linked: ${stats.ingLinked} | bottle-links: ${stats.bottleLinks} | skipped: ${stats.skippedRows}`);
  console.log(`created: ${stats.createdItems} menu items, ${stats.createdMats} raw materials`);
  if (unmatchedItems.length) console.log(`unmatched items (${unmatchedItems.length}): ${unmatchedItems.slice(0, 30).join(' | ')}`);
  if (unmatchedMats.length) console.log(`unmatched materials (${unmatchedMats.length}): ${unmatchedMats.join(' | ')}`);
  if (conflicts.length) console.log(`conflicts skipped (${conflicts.length}):\n  ${conflicts.slice(0, 40).join('\n  ')}`);

  if (APPLY) {
    fs.copyFileSync(DB_PATH, DB_PATH + '.pre-recipe-import.bak');
    fs.writeFileSync(DB_PATH, Buffer.from(db.export()));
    console.log('db written, backup → .pre-recipe-import.bak');
  }
})();
