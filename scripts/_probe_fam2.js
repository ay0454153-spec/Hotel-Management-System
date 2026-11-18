// Narrow down which clause of the family fallback breaks on sql.js.
const fs = require('fs');
const initSqlJs = require('sql.js');

const DBP = 'C:\\Users\\sachR\\AppData\\Roaming\\samindra\\clients\\hotel-deepali\\samindra.db';

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DBP));

  const cols = {};
  db.exec('PRAGMA table_info(inventory_items)')[0].values.forEach(v => { cols[v[1]] = v[2] });
  console.log('inv has parent_item_id:', 'parent_item_id' in cols, '| is_parent_brand:', 'is_parent_brand' in cols);
  const mcols = {};
  db.exec('PRAGMA table_info(menu_items)')[0].values.forEach(v => { mcols[v[1]] = v[2] });
  console.log('menu has peg_size_ml:', 'peg_size_ml' in mcols, '| inventory_item_id:', 'inventory_item_id' in mcols);

  const tests = {
    'A id-only': `f.id = ii.id`,
    'B +child': `f.id = ii.id OR f.parent_item_id = ii.id`,
    'C +parent': `f.id = ii.id OR f.parent_item_id = ii.id OR f.id = ii.parent_item_id`,
    'D +sibling': `f.id = ii.id OR f.parent_item_id = ii.id OR f.id = ii.parent_item_id OR (ii.parent_item_id IS NOT NULL AND f.parent_item_id = ii.parent_item_id)`,
  };
  for (const [label, where] of Object.entries(tests)) {
    const sql = `SELECT ii.id, (SELECT m.id FROM menu_items m JOIN inventory_items f ON f.id = m.inventory_item_id WHERE m.peg_size_ml IS NULL AND (${where}) LIMIT 1) AS mid FROM inventory_items ii LIMIT 3`;
    try {
      const r = db.exec(sql);
      console.log(label, 'OK →', JSON.stringify(r[0]?.values?.slice(0, 3) || []));
    } catch (e) { console.log(label, 'FAILS:', e.message); }
  }

  // ORDER BY outer ref inside subquery
  try {
    const r = db.exec(`SELECT ii.id, (SELECT m.id FROM menu_items m WHERE m.inventory_item_id = ii.id ORDER BY (m.inventory_item_id = ii.id) DESC LIMIT 1) AS mid FROM inventory_items ii LIMIT 3`);
    console.log('E orderby OK →', JSON.stringify(r[0]?.values?.slice(0, 3) || []));
  } catch (e) { console.log('E orderby FAILS:', e.message); }
})();
