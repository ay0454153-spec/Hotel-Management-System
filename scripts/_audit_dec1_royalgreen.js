// Royal Green pair + all stem-dup pairs detail
const fs = require('fs');
const initSqlJs = require('sql.js');
const DBP = 'C:/Users/sachR/Downloads/hotelbardost-backup-1796041897365.db';
(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DBP));
  const all = (q, p = []) => { const s = db.prepare(q); s.bind(p); const r = []; while (s.step()) r.push(s.getAsObject()); s.free(); return r; };

  const pairs = [[229, 649], [323, 610], [593, 631]];
  for (const [a, b] of pairs) {
    console.log(`\n===== PAIR ${a} / ${b} =====`);
    for (const id of [a, b]) {
      const it = all(`SELECT id,name,display_name,category,bottle_size_ml,unit,scm_item_code,mrp,cost_per_unit,excise_class,current_stock,store_stock,counter_stock,created_at,updated_at FROM inventory_items WHERE id=?`, [id])[0];
      console.log(JSON.stringify(it));
      const pl = all(`SELECT pi.id pi_id, pi.purchase_id, pi.item_name, pi.quantity, pi.rate, p.tp_number, p.created_at p_created, p.status FROM purchase_items pi JOIN purchases p ON p.id=pi.purchase_id WHERE pi.inventory_item_id=?`, [id]);
      pl.forEach(r => console.log('  purchase:', JSON.stringify(r)));
      const menu = all(`SELECT id,name,price,is_available,category FROM menu_items WHERE inventory_item_id=?`, [id]);
      menu.forEach(r => console.log('  menu:', JSON.stringify(r)));
      const mv = all(`SELECT id,movement_type,quantity,reference_id,notes,created_at FROM stock_movements WHERE inventory_item_id=? ORDER BY id`, [id]);
      mv.forEach(r => console.log('  mov:', JSON.stringify(r)));
    }
  }
})();
