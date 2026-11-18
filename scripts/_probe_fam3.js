// Verify the full family-fallback query (ORDER BY m.id variant) on the real DB.
const fs = require('fs');
const initSqlJs = require('sql.js');

const DBP = 'C:\\Users\\sachR\\AppData\\Roaming\\samindra\\clients\\hotel-deepali\\samindra.db';

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DBP));

  const FAM_JOIN = 'JOIN inventory_items f ON f.id = m.inventory_item_id';
  const FAM_WHERE = `m.peg_size_ml IS NULL AND (
      f.id = ii.id OR f.parent_item_id = ii.id
      OR f.id = ii.parent_item_id
      OR (ii.parent_item_id IS NOT NULL AND f.parent_item_id = ii.parent_item_id)
    )`;
  const OWN_FIRST = `ORDER BY m.id LIMIT 1`;
  const query = `SELECT ii.*,
    (SELECT m.id FROM menu_items m ${FAM_JOIN} WHERE ${FAM_WHERE} ${OWN_FIRST}) as menu_item_id,
    (SELECT m.price FROM menu_items m ${FAM_JOIN} WHERE ${FAM_WHERE} ${OWN_FIRST}) as sale_price,
    (SELECT p.price FROM menu_item_prices p
      JOIN menu_items m ON p.menu_item_id = m.id ${FAM_JOIN}
      WHERE ${FAM_WHERE} AND p.tier = 'mrp' ${OWN_FIRST}) as mrp_price,
    (SELECT COUNT(*) FROM menu_items m JOIN categories c ON c.id = m.category_id
      WHERE m.inventory_item_id = ii.id AND COALESCE(c.item_type,'kitchen') <> 'bar') as dish_link
    FROM inventory_items ii ORDER BY ii.name`;
  try {
    const stmt = db.prepare(query);
    stmt.bind([]);
    let n = 0, priced = 0;
    const samples = [];
    while (stmt.step()) {
      const o = stmt.getAsObject();
      n++;
      if (o.sale_price > 0) { priced++; if (samples.length < 8) samples.push(`${o.name} → ₹${o.sale_price} (mid ${o.menu_item_id})`); }
    }
    stmt.free();
    console.log(`FULL QUERY OK — ${n} items, ${priced} priced`);
    samples.forEach(s => console.log('  ', s));
  } catch (e) {
    console.log('FULL QUERY FAILS:', e.message);
  }
})();
