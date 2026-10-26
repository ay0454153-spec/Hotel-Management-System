// End-to-end food kitchen stock: inventory row per Food menu item + menu link.
// Pattern = direct link (consumeFromStore, 1 plate per sale) — same as Snack 10 path.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DB));
  const all = (s, p = []) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };

  const before = all('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=0')[0][0];
  const food = all(`SELECT m.id, m.name FROM menu_items m JOIN categories c ON c.id=m.category_id WHERE c.item_type='kitchen' ORDER BY m.id`);
  console.log(`kitchen items before: ${before} | food menu items: ${food.length}`);

  const existing = new Set(all('SELECT name FROM inventory_items').map((r) => String(r[0]).toLowerCase()));
  const alreadyLinked = new Set(all('SELECT inventory_item_id FROM menu_items WHERE inventory_item_id IS NOT NULL').map((r) => r[0]));

  db.run('BEGIN');
  const insInv = db.prepare(`INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, min_stock_level, cost_per_unit, is_liquor, created_at, updated_at)
    VALUES (?, 'Food', 0, 0, 0, 'pieces', 0, 0, 0, datetime('now','localtime'), datetime('now','localtime'))`);
  const updMenu = db.prepare('UPDATE menu_items SET inventory_item_id=? WHERE id=?');
  let created = 0, linkedToExisting = 0, skipped = [];
  for (const [mid, name] of food) {
    const row = all('SELECT inventory_item_id FROM menu_items WHERE id=?', [mid])[0][0];
    if (row) continue; // already linked
    const nm = String(name);
    if (existing.has(nm.toLowerCase())) {
      // reuse the inventory row if a same-named one exists (idempotent re-run)
      const iid = all('SELECT id FROM inventory_items WHERE lower(name)=lower(?) LIMIT 1', [nm])[0][0];
      updMenu.run([iid, mid]); linkedToExisting++;
    } else {
      insInv.run([nm]);
      const newId = all('SELECT id FROM inventory_items WHERE rowid=last_insert_rowid()')[0][0];
      updMenu.run([newId, mid]); existing.add(nm.toLowerCase()); created++;
    }
  }
  insInv.free(); updMenu.free();
  db.run('COMMIT');

  fs.writeFileSync(DB, Buffer.from(db.export()));

  const db2 = new SQL.Database(fs.readFileSync(DB));
  const a2 = (s, p = []) => { const r = db2.exec(s, p); return r.length ? r[0].values : []; };
  console.log(`created: ${created} | reused-existing: ${linkedToExisting} | skipped: ${skipped.length}`);
  console.log('kitchen inventory now:', a2('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=0')[0][0]);
  console.log('Food category rows:', a2("SELECT COUNT(*) FROM inventory_items WHERE category='Food'")[0][0]);
  console.log('food menu linked:', a2(`SELECT COUNT(*) FROM menu_items m JOIN categories c ON c.id=m.category_id WHERE c.item_type='kitchen' AND m.inventory_item_id IS NOT NULL`)[0][0]);
  console.log('food menu unlinked:', a2(`SELECT COUNT(*) FROM menu_items m JOIN categories c ON c.id=m.category_id WHERE c.item_type='kitchen' AND m.inventory_item_id IS NULL`)[0][0]);
  console.log('total inventory:', a2('SELECT COUNT(*) FROM inventory_items')[0][0]);
  console.log('sample:', JSON.stringify(a2(`SELECT ii.id, ii.name, ii.category, mi.price FROM inventory_items ii JOIN menu_items mi ON mi.inventory_item_id=ii.id WHERE ii.category='Food' ORDER BY ii.id LIMIT 5`)));
  db.close(); db2.close();
})();
