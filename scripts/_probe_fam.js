// Probe the inventory:getAll family-fallback SQL on the real DB copy.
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
  const OWN_FIRST = `ORDER BY (m.inventory_item_id = ii.id) DESC LIMIT 1`;
  const query = `SELECT ii.*,
    (SELECT m.id FROM menu_items m ${FAM_JOIN} WHERE ${FAM_WHERE} ${OWN_FIRST}) as menu_item_id,
    (SELECT m.price FROM menu_items m ${FAM_JOIN} WHERE ${FAM_WHERE} ${OWN_FIRST}) as sale_price,
    (SELECT p.price FROM menu_item_prices p
      JOIN menu_items m ON p.menu_item_id = m.id ${FAM_JOIN}
      WHERE ${FAM_WHERE} AND p.tier = 'mrp' ${OWN_FIRST}) as mrp_price,
    (SELECT COUNT(*) FROM menu_items m JOIN categories c ON c.id = m.category_id
      WHERE m.inventory_item_id = ii.id AND COALESCE(c.item_type,'kitchen') <> 'bar') as dish_link
    FROM inventory_items ii LIMIT 5`;
  try {
    const stmt = db.prepare(query);
    stmt.bind([]);
    let n = 0;
    while (stmt.step()) { n++; console.log(stmt.getAsObject().name, '→', stmt.getAsObject().sale_price); }
    stmt.free();
    console.log('JOIN-variant OK,', n, 'rows');
  } catch (e) {
    console.log('JOIN-variant FAILS:', e.message);
  }

  // Minimal single-subquery test — is ii visible one level out at all?
  try {
    const r = db.exec(`SELECT ii.id, (SELECT m.id FROM menu_items m WHERE m.inventory_item_id = ii.id LIMIT 1) AS mid FROM inventory_items ii LIMIT 3`);
    console.log('simple corr OK:', JSON.stringify(r[0]?.values || []));
  } catch (e) { console.log('simple corr FAILS:', e.message); }

  // JOIN at one level out
  try {
    const r = db.exec(`SELECT ii.id, (SELECT m.id FROM menu_items m JOIN inventory_items f ON f.id = m.inventory_item_id WHERE f.id = ii.id LIMIT 1) AS mid FROM inventory_items ii LIMIT 3`);
    console.log('join-corr OK:', JSON.stringify(r[0]?.values || []));
  } catch (e) { console.log('join-corr FAILS:', e.message); }
})();
