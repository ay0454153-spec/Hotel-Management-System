// probe Madera dup pair + review full match map
const fs = require('fs');
const init = require('sql.js');
const match = require('./_match_deepali_csv2_out.json');

init().then(SQL => {
  const db = new SQL.Database(fs.readFileSync('C:/Users/sachR/Downloads/hotelbardost-backup-1794905287062.db'));
  const g = (s, p) => { const st = db.prepare(s); if (p) st.bind(p); const out = []; while (st.step()) out.push(st.getAsObject()); st.free(); return out; };

  console.log('--- Madera candidates 184/660/661 + siblings ---');
  g(`SELECT i.id,i.name,i.bottle_size_ml,i.category,i.scm_item_code,i.mrp,i.current_stock,
      (SELECT COUNT(*) FROM stock_movements sm WHERE sm.inventory_item_id=i.id) movs,
      (SELECT COUNT(*) FROM menu_items mi WHERE mi.inventory_item_id=i.id) menus,
      (SELECT COUNT(*) FROM daily_register_items d WHERE d.inventory_item_id=i.id) reg
    FROM inventory_items i WHERE i.id IN (184,660,661,185)`).forEach(r => console.log(' ', JSON.stringify(r)));

  console.log('--- menu rows pointing at 184/660/661 ---');
  g(`SELECT id,name,peg_size_ml,price,is_available,inventory_item_id FROM menu_items WHERE inventory_item_id IN (184,660,661)`)
    .forEach(r => console.log(' ', JSON.stringify(r)));

  console.log('--- spot-check matched rows ---');
  [0, 4, 12, 14, 40, 54, 61, 75, 82, 90, 104, 111, 113, 119, 120, 121, 122, 127, 128, 129, 131, 132, 136, 139, 140, 142, 144, 145, 146, 147, 148, 149, 150, 151, 152, 153].forEach(i => {
    const r = match.rows[i];
    if (r) console.log(`${String(i).padStart(3)} ${r.brand} => ${r.invIds.join(',')} ${r.items.filter(Boolean).join(' || ')}`);
  });
});
