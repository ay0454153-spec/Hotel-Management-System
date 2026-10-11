// Read-only menu-item audit — duplicates, availability, orphan categories,
// POS-invisible rows. Usage: node scripts/_audit-menu-items.js
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db');

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  const db = new SQL.Database(fs.readFileSync(DB));
  const q = (sql) => { const s = db.prepare(sql); const r = []; while (s.step()) r.push(s.getAsObject()); s.free(); return r; };

  console.log('=== TOTALS ===');
  console.log(q("SELECT COUNT(*) total, SUM(is_available) available, COUNT(*)-SUM(is_available) unavailable FROM menu_items")[0]);

  console.log('\n=== DUPLICATE NAMES (same name, same category) ===');
  q(`SELECT name, category_id, COUNT(*) c, GROUP_CONCAT(id) ids, GROUP_CONCAT(price) prices, GROUP_CONCAT(is_available) avail
     FROM menu_items GROUP BY LOWER(TRIM(name)), category_id HAVING c>1 ORDER BY c DESC`)
    .forEach(r => console.log(`${r.c}x  [cat ${r.category_id}] "${r.name}"  ids=${r.ids} prices=${r.prices} avail=${r.avail}`));

  console.log('\n=== DUPLICATE NAMES (same name, DIFFERENT categories) ===');
  q(`SELECT name, COUNT(*) c, GROUP_CONCAT(category_id) cats, GROUP_CONCAT(id) ids
     FROM menu_items GROUP BY LOWER(TRIM(name)) HAVING c>1 AND COUNT(DISTINCT category_id)>1 ORDER BY c DESC`)
    .forEach(r => console.log(`${r.c}x  "${r.name}"  cats=${r.cats} ids=${r.ids}`));

  console.log('\n=== ORPHAN CATEGORY (category_id not in categories) ===');
  q(`SELECT mi.id, mi.name, mi.category_id, mi.is_available, mi.price
     FROM menu_items mi LEFT JOIN categories c ON mi.category_id=c.id WHERE c.id IS NULL`)
    .forEach(r => console.log(`id=${r.id} "${r.name}" cat=${r.category_id} avail=${r.is_available} price=${r.price}`));

  console.log('\n=== NULL/EMPTY category_id ===');
  q(`SELECT id, name, category_id, is_available, price FROM menu_items WHERE category_id IS NULL OR category_id=''`)
    .forEach(r => console.log(`id=${r.id} "${r.name}" cat=${r.category_id} avail=${r.is_available} price=${r.price}`));

  console.log('\n=== UNAVAILABLE items (hidden from POS) by category ===');
  q(`SELECT c.name cat, COUNT(*) c FROM menu_items mi LEFT JOIN categories c ON mi.category_id=c.id
     WHERE mi.is_available=0 GROUP BY c.name ORDER BY c DESC`).forEach(r => console.log(`${r.c}x  ${r.cat}`));

  console.log('\n=== UNAVAILABLE item names ===');
  q(`SELECT mi.id, mi.name, c.name cat, mi.price FROM menu_items mi LEFT JOIN categories c ON mi.category_id=c.id
     WHERE mi.is_available=0 ORDER BY c.name, mi.name LIMIT 60`).forEach(r => console.log(`  [${r.cat}] ${r.name} (id ${r.id}, ₹${r.price})`));

  console.log('\n=== DUPLICATE short_codes ===');
  q(`SELECT short_code, COUNT(*) c, GROUP_CONCAT(id) ids FROM menu_items
     WHERE short_code IS NOT NULL AND TRIM(short_code)!='' GROUP BY LOWER(TRIM(short_code)) HAVING c>1`)
    .forEach(r => console.log(`${r.c}x  code="${r.short_code}" ids=${r.ids}`));

  console.log('\n=== DUPLICATE barcodes ===');
  q(`SELECT barcode, COUNT(*) c, GROUP_CONCAT(id) ids FROM menu_items
     WHERE barcode IS NOT NULL AND TRIM(barcode)!='' GROUP BY TRIM(barcode) HAVING c>1`)
    .forEach(r => console.log(`${r.c}x  bc="${r.barcode}" ids=${r.ids}`));

  console.log('\n=== Items in categories with item_type/item list (sanity) ===');
  q(`SELECT c.item_type, COUNT(*) c FROM menu_items mi JOIN categories c ON mi.category_id=c.id
     GROUP BY c.item_type`).forEach(r => console.log(`${r.c}x  type=${r.item_type}`));

  console.log('\n=== Zero/NULL price available items ===');
  q(`SELECT mi.id, mi.name, c.name cat FROM menu_items mi LEFT JOIN categories c ON mi.category_id=c.id
     WHERE mi.is_available=1 AND (mi.price IS NULL OR mi.price=0) ORDER BY cat`).forEach(r => console.log(`  [${r.cat}] ${r.name} (id ${r.id})`));

  db.close();
})();
