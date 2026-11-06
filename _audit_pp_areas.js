const fs = require('fs'), os = require('os'), path = require('path');
(async () => {
  const SQL = await require('sql.js')();
  const db = new SQL.Database(fs.readFileSync(path.join(os.tmpdir(), 'sarovar-audit-copy.db')));
  const all = (q) => { const st = db.prepare(q); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o; };
  console.log('area_price_map:', JSON.stringify(all(`SELECT value FROM settings WHERE key='area_price_map'`)));
  console.log('floors:', JSON.stringify(all(`SELECT DISTINCT floor_name FROM tables`)));
  console.log('external_id col exists:', all(`SELECT COUNT(*) c FROM pragma_table_info('menu_items') WHERE name='external_id'`));
  console.log('menu_item_prices schema:', all(`SELECT sql FROM sqlite_master WHERE name='menu_item_prices'`));
  console.log('unique on menu_item_prices?:', all(`SELECT name,sql FROM sqlite_master WHERE tbl_name='menu_item_prices' AND type='index'`));
  console.log('inventory barcode index:', all(`SELECT name,sql FROM sqlite_master WHERE tbl_name='inventory_items' AND type='index'`));
  console.log('sample csv-id check — menu items with name match:', all(`SELECT COUNT(*) c FROM menu_items WHERE barcode IS NOT NULL AND barcode<>''`));
})();
