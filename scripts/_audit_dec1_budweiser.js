// Focused audit: Budweiser Magnum dup + purchase-4 movements + scm_code_map
const fs = require('fs');
const initSqlJs = require('sql.js');
const path = require('path');
const DBP = 'C:/Users/sachR/Downloads/hotelbardost-backup-1796041897365.db';

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DBP));
  const all = (q, p = []) => { const s = db.prepare(q); s.bind(p); const r = []; while (s.step()) r.push(s.getAsObject()); s.free(); return r; };

  const out = {};
  out.budweiser_items = all(`SELECT id,name,display_name,category,bottle_size_ml,unit,cost_per_unit,mrp,scm_item_code,barcode,excise_class,origin,is_liquor,current_stock,store_stock,counter_stock,created_at,updated_at,preferred_supplier_id FROM inventory_items WHERE name LIKE '%Budweiser%' OR display_name LIKE '%Budwiser%' OR display_name LIKE '%Budweiser%'`);
  out.scm_map_cols = all(`PRAGMA table_info(scm_code_map)`).map(c => c.name);
  out.scm_map_all = all(`SELECT * FROM scm_code_map ORDER BY rowid DESC LIMIT 50`);
  out.purchase4_movements = all(`SELECT * FROM stock_movements WHERE reference_type='purchase' AND reference_id=4`);
  out.purchase3_movements = all(`SELECT * FROM stock_movements WHERE reference_type='purchase' AND reference_id IN (1,2,3)`);
  out.movements_for_678_679 = all(`SELECT * FROM stock_movements WHERE inventory_item_id IN (104,678,679) ORDER BY id`);
  out.menu_items_bud = all(`SELECT * FROM menu_items WHERE name LIKE '%Budweiser%' OR name LIKE '%Budwiser%'`);
  out.items_104_677 = all(`SELECT id,name,display_name,category,bottle_size_ml,unit,scm_item_code,mrp,created_at FROM inventory_items WHERE id IN (104,677,602,532,600,535,261,285,229)`);

  const p = path.join(__dirname, '_audit_dec1_budweiser_out.json');
  fs.writeFileSync(p, JSON.stringify(out, null, 2));
  console.log('written', p);
})().catch(e => { console.error(e); process.exit(1); });
