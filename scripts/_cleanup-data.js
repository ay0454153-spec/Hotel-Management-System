// Data cleanup for handover: assign categories to NULL-category items,
// zero negative stock, fix current_stock mismatch. Dry-run default.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');
const DB = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'samindra.db');
const APPLY = process.argv.includes('--apply');
const norm = (s) => String(s || '').trim().toLowerCase();

// keyword -> category name (existing or to-create)
const RULES = [
  [/pepsi|7up|soda|mirinda|frooti|red bull|rio|boom|jeera soda|mineral water|energy drink/, 'BEVERAGES'],
  [/gold flake|four square|cigarette/, 'CIGARETTES'],
  [/wafer|^snacks$|^glass$|burge/, 'SNACKS'],
  [/plain rice|jeera rice|steam rice|veg fried rice|veg pulav|veg biryani/, 'VEG RICE'],
  [/roti|naan/, 'ROTI / NAAN'],
  [/thali/, 'THALI'],
  // existing categories
  [/gav chi handi|chi handi|mutton handi|chi masala|gav chi masala|fish curry|gav kombda/, 'SPECIAL NON VEG'],
  [/chi roast|chi 65|chi crispy|chi charge|boil eggs/, 'NON VEG STARTER'],
  [/chi fried rice|chi triple fry rice/, 'NON VEG RICE'],
  [/chi biryani/, 'NON VEG BIRYANI'],
  [/chi\. chilly|chi manchaun/, 'STARTER NON VEG CHINESE'],
  [/chi\. noodle/, 'NON VEG NOODLE'],
  [/paneer matar|paneer bhurji|green peas|soyabin masala|chana masala|baingan masala/, 'VEG SPECIAL BHAJI'],
  [/soyabean chilly|paneer crispy|paneer pakoda/, 'STARTER CHINESE'],
  [/papad|nagali/, 'VEG STARTER'],
  [/veg noodles/, 'VEG NOODLES'],
  [/shev masala/, 'VEG BHAJI'],
];

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  const db = new SQL.Database(fs.readFileSync(DB));
  const all = (s, p) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };
  const one = (s, p) => { const v = all(s, p); return v.length ? v[0] : null; };
  const scalar = (s, p) => { const r = one(s, p); return r ? r[0] : null; };

  const catId = {};
  all('SELECT id, name FROM categories').forEach(r => { catId[norm(r[1])] = r[0]; });
  const catFor = (name) => {
    if (catId[norm(name)]) return catId[norm(name)];
    if (APPLY) {
      db.run('INSERT INTO categories (name, icon, sort_order) VALUES (?, ?, 50)', [name, '🍽️']);
      catId[norm(name)] = scalar('SELECT last_insert_rowid()');
    }
    return catId[norm(name)] || null;
  };

  const nullItems = all('SELECT id, name FROM menu_items WHERE is_available=1 AND category_id IS NULL');
  const assigned = [], unassigned = [];
  if (APPLY) db.run('BEGIN');
  for (const [id, name] of nullItems) {
    const n = norm(name);
    const rule = RULES.find(([re]) => re.test(n));
    if (!rule) { unassigned.push(name); continue; }
    const cid = catFor(rule[1]);
    if (APPLY && cid) db.run('UPDATE menu_items SET category_id=? WHERE id=?', [cid, id]);
    assigned.push({ name, cat: rule[1] });
  }

  // zero negative stock + fix mismatch
  const neg = all('SELECT id, name, store_stock, counter_stock, current_stock FROM inventory_items WHERE store_stock<0 OR counter_stock<0 OR current_stock<0');
  const mismatch = all('SELECT id, name, store_stock, counter_stock, current_stock FROM inventory_items WHERE current_stock != store_stock+counter_stock');
  if (APPLY) {
    neg.forEach(([id]) => db.run('UPDATE inventory_items SET store_stock=MAX(store_stock,0), counter_stock=MAX(counter_stock,0), current_stock=MAX(current_stock,0) WHERE id=?', [id]));
    mismatch.forEach(([id]) => db.run('UPDATE inventory_items SET current_stock = store_stock + counter_stock WHERE id=?', [id]));
    db.run('COMMIT');
  }

  // report
  const byCat = {};
  assigned.forEach(a => { (byCat[a.cat] = byCat[a.cat] || []).push(a.name); });
  console.log(`categorized: ${assigned.length}/${nullItems.length}`);
  Object.entries(byCat).forEach(([c, items]) => console.log(`  ${c} (${items.length}): ${items.slice(0, 8).join(', ')}${items.length > 8 ? '…' : ''}`));
  if (unassigned.length) console.log('UNASSIGNED:', unassigned.join(' | '));
  console.log(`\nnegative stock zeroed: ${neg.length}`, neg.map(r => r[1]).join(', '));
  console.log(`stock mismatch fixed: ${mismatch.length}`, mismatch.map(r => r[1]).join(', '));
  if (APPLY) {
    console.log('\nremaining NULL-category:', scalar('SELECT COUNT(*) FROM menu_items WHERE is_available=1 AND category_id IS NULL'));
    console.log('remaining negative stock:', scalar('SELECT COUNT(*) FROM inventory_items WHERE store_stock<0 OR counter_stock<0 OR current_stock<0'));
    console.log('remaining mismatch:', scalar('SELECT COUNT(*) FROM inventory_items WHERE current_stock != store_stock+counter_stock'));
    fs.writeFileSync(DB, Buffer.from(db.export()));
    console.log('DB WRITTEN');
  } else console.log('\nDRY RUN — re-run with --apply');
  db.close();
})();
