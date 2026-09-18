// scripts/client-liquor-import.js
// HOTEL DEEPALI liquor migration — replace old Samindra liquor with the
// client's items. Update matched items to client prices, insert missing
// client items (derived peg prices), deactivate old items with no client
// counterpart, relink to client RMs. Bottle-unit stock (native peg path).
//
//   node scripts/client-liquor-import.js          -> dry run
//   node scripts/client-liquor-import.js --apply  -> writes to samindra.db
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { parseRawMaterialFile, parseRecipeFile } = require('../electron/utils/clientImportParser');

const DB_PATH = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'samindra.db');
const D = 'C:/Users/sachR/Downloads/';
const APPLY = process.argv.includes('--apply');
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const LIQUOR_CATS = new Set(['whisky','strong beer','mild beer','wines','vodka','scotch','gin','rum','brandy','breezer','beer','wine','liquor']);

// brand+size key for matching "Oaksmith Gold (60 Ml)" ~ "Oaksmith gold 60ml"
function parseItem(name) {
  const m = String(name).match(/(\d+)\s*ml/i);
  const size = m ? +m[1] : null;
  const brand = norm(name).replace(/\(.*?\)/g, '').replace(/\d+\s*ml/g, '').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
  return { brand, size };
}
const mlFromName = (s) => { const m = String(s).match(/(\d+)\s*ml/i); return m ? +m[1] : null; };

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  const db = new SQL.Database(fs.readFileSync(DB_PATH));
  const all = (s, p) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };
  const one = (s, p) => { const v = all(s, p); return v.length ? v[0] : null; };
  const scalar = (s, p) => { const r = one(s, p); return r ? r[0] : null; };

  // ---- client RMs (from file, keyed by norm name) ----
  const rm = parseRawMaterialFile(D + 'RawMaterial_Report_2026_09_16_04_28_06.xlsx');
  const rmByName = {};
  rm.items.forEach(it => { rmByName[norm(it.name)] = it; });
  // DB inventory ids for client RMs
  const dbInvByName = {};
  all('SELECT id, name FROM inventory_items').forEach(r => { dbInvByName[norm(r[1])] = r[0]; });

  // ---- client liquor items from recipe report ----
  const rc = parseRecipeFile(D + 'Recipe_Report_2026_09_16_04_28_17.xls');
  const clientItems = [];
  for (const it of rc.items) {
    const ing = it.ingredients[0];
    if (!ing) continue;
    const rmIt = rmByName[norm(ing.raw_material)];
    if (!rmIt || !LIQUOR_CATS.has(norm(rmIt.category))) continue; // food -> skip
    const invId = dbInvByName[norm(ing.raw_material)] || null;
    const conv = Number(rmIt.conversion_qty) || 0;
    const isPartial = /ml/i.test(String(ing.unit)) && conv > 0 && Number(ing.quantity) < conv;
    const transf = Number(rmIt.transfer_price) || 0;
    // bottle ml: conv for bottal->ML RMs; else parse RM name; else item name
    const bottleMl = conv > 0 && /ml/i.test(String(rmIt.consumption_unit)) ? conv
      : (mlFromName(rmIt.name) || mlFromName(it.name) || conv || 0);
    const pegMl = isPartial ? Number(ing.quantity) : bottleMl;
    const price = transf > 0 ? (isPartial ? Math.round(transf * Number(ing.quantity) / conv) : transf) : 0;
    clientItems.push({ name: it.name, extId: it.external_id, rmName: ing.raw_material, invId, rmCat: rmIt.category, isPartial, pegMl, bottleMl, price, transf });
  }

  // ---- categories: map RM cat -> categories.id (create missing) ----
  const catMap = { whisky: 'Whisky', vodka: 'Vodka', gin: 'Gin', rum: 'Rum', wines: 'Wine', wine: 'Wine', beer: 'Beer', scotch: 'Scotch', brandy: 'Brandy', breezer: 'Breezer', 'strong beer': 'Strong Beer', 'mild beer': 'Mild Beer', liquor: 'Liquor' };
  const catId = {};
  all('SELECT id, name FROM categories').forEach(r => { catId[norm(r[1])] = r[0]; });
  const newCats = [];
  const catFor = (rmCat) => {
    const want = catMap[norm(rmCat)] || 'Liquor';
    if (catId[norm(want)]) return catId[norm(want)];
    if (APPLY) {
      db.run('INSERT INTO categories (name, icon, sort_order) VALUES (?, ?, 99)', [want, '🥃']);
      catId[norm(want)] = scalar('SELECT last_insert_rowid()');
    }
    newCats.push(want);
    return catId[norm(want)] || null;
  };

  // ---- match client items to existing menu_items by (brand,size) ----
  const dbLiquor = all('SELECT id, name, price, peg_size_ml, inventory_item_id, is_available FROM menu_items WHERE is_liquor = 1');
  const oldByKey = {};
  dbLiquor.forEach(r => { const p = parseItem(r[1]); (oldByKey[p.brand + '|' + p.size] = oldByKey[p.brand + '|' + p.size] || []).push(r); });

  const updates = [], inserts = [], noPrice = [];
  const matchedOldIds = new Set();
  for (const ci of clientItems) {
    const p = parseItem(ci.name);
    const size = p.size || ci.bottleMl;
    const cands = oldByKey[p.brand + '|' + size] || [];
    const hit = cands.find(r => !matchedOldIds.has(r[0]));
    if (hit) { matchedOldIds.add(hit[0]); updates.push({ id: hit[0], oldName: hit[1], oldPrice: hit[2], ci }); }
    else inserts.push(ci);
    if (ci.price === 0) noPrice.push(ci.name);
  }
  const deactivations = dbLiquor.filter(r => !matchedOldIds.has(r[0]));

  // ---- report ----
  console.log(`client liquor items: ${clientItems.length}`);
  console.log(`UPDATE matched: ${updates.length} | INSERT new: ${inserts.length} | DEACTIVATE old: ${deactivations.length} | no-price(₹0): ${noPrice.length}`);
  console.log('\n=== UPDATES (old -> client price) sample 15 ===');
  updates.slice(0, 15).forEach(u => console.log(`  ${u.oldName} ₹${u.oldPrice} -> ${u.ci.name} ₹${u.ci.price} [peg ${u.ci.pegMl}ml, rm ${u.ci.rmName}]`));
  console.log('\n=== INSERTS sample 15 ===');
  inserts.slice(0, 15).forEach(ci => console.log(`  + ${ci.name} ₹${ci.price} [peg ${ci.pegMl}ml/${ci.bottleMl}ml, ${ci.rmCat}]`));
  console.log('\n=== DEACTIVATIONS sample 15 ===');
  deactivations.slice(0, 15).forEach(r => console.log(`  - ${r[1]} (was ₹${r[2]})`));
  if (noPrice.length) console.log('\nNO-PRICE items:', noPrice.join(' | '));
  if (newCats.length) console.log('new categories:', [...new Set(newCats)].join(', '));

  if (!APPLY) { console.log('\nDRY RUN — re-run with --apply'); db.close(); return; }

  // ---- apply ----
  db.run('BEGIN');
  // 1. client liquor RMs -> bottle-unit stock
  let rmFixed = 0;
  for (const ci of clientItems) {
    if (!ci.invId || !ci.bottleMl) continue;
    db.run("UPDATE inventory_items SET unit='bottles', bottle_size_ml=? WHERE id=?", [ci.bottleMl, ci.invId]);
    rmFixed++;
  }
  // 2. updates
  for (const u of updates) {
    const ci = u.ci;
    db.run(`UPDATE menu_items SET name=?, price=?, peg_size_ml=?, inventory_item_id=?, category_id=?, is_available=1, import_source='client_liquor' WHERE id=?`,
      [ci.name, ci.price, ci.pegMl, ci.invId, catFor(ci.rmCat), u.id]);
  }
  // 3. inserts
  for (const ci of inserts) {
    db.run(`INSERT INTO menu_items (name, price, category_id, is_available, is_liquor, peg_size_ml, inventory_item_id, external_id, import_source)
            VALUES (?, ?, ?, 1, 1, ?, ?, ?, 'client_liquor')`,
      [ci.name, ci.price, catFor(ci.rmCat), ci.pegMl, ci.invId, ci.extId || null]);
  }
  // 4. deactivate old
  for (const r of deactivations) db.run('UPDATE menu_items SET is_available=0 WHERE id=?', [r[0]]);
  db.run('COMMIT');

  // verify
  console.log('\n=== VERIFY ===');
  console.log('menu_items total:', scalar('SELECT COUNT(*) FROM menu_items'));
  console.log('liquor available:', scalar('SELECT COUNT(*) FROM menu_items WHERE is_liquor=1 AND is_available=1'));
  console.log('liquor deactivated:', scalar('SELECT COUNT(*) FROM menu_items WHERE is_liquor=1 AND is_available=0'));
  console.log('liquor ₹0 (flagged):', scalar('SELECT COUNT(*) FROM menu_items WHERE is_liquor=1 AND is_available=1 AND price=0'));
  console.log('RMs set to bottles:', rmFixed);
  fs.writeFileSync(DB_PATH, Buffer.from(db.export()));
  console.log('\nDB WRITTEN:', DB_PATH);
  db.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
