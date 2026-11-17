const fs = require('fs');
const init = require('sql.js');
init().then(SQL => {
  const db = new SQL.Database(fs.readFileSync('C:/Users/sachR/Downloads/hotelbardost-backup-1794905287062.db'));
  const g = (s) => { try { const r = db.exec(s); return r.length ? r[0].values : []; } catch (e) { return [['ERR ' + e.message]]; } };

  console.log('--- non-liquor stock state ---');
  g('SELECT COUNT(*), ROUND(SUM(store_stock),2), ROUND(SUM(counter_stock),2), ROUND(SUM(current_stock),2), SUM(CASE WHEN store_stock!=0 OR counter_stock!=0 THEN 1 ELSE 0 END) FROM inventory_items WHERE is_liquor=0').forEach(r => console.log('  non-liquor: items=' + r[0] + ' store=' + r[1] + ' counter=' + r[2] + ' current=' + r[3] + ' nonzero=' + r[4]));
  g('SELECT id,name,store_stock,counter_stock,category FROM inventory_items WHERE is_liquor=0 AND (store_stock!=0 OR counter_stock!=0) LIMIT 40').forEach(r => console.log('   nz>', r.join(' | ')));

  console.log('--- negative stock (any) ---');
  g('SELECT COUNT(*) FROM inventory_items WHERE store_stock<0 OR counter_stock<0').forEach(r => console.log('  neg rows:', r[0]));
  g('SELECT id,name,store_stock,counter_stock FROM inventory_items WHERE store_stock<0 OR counter_stock<0 LIMIT 30').forEach(r => console.log('   neg>', r.join(' | ')));

  console.log('--- daily_register_items sample ---');
  g('PRAGMA table_info(daily_register_items)').forEach(r => console.log('  col', r[1]));
  g('SELECT * FROM daily_register_items LIMIT 5').forEach(r => console.log('  ', JSON.stringify(r)));

  console.log('--- menu_items liquor-linked count / unlinked liquor inv ---');
  g('SELECT COUNT(*) FROM menu_items mi JOIN inventory_items i ON i.id=mi.inventory_item_id WHERE i.is_liquor=1').forEach(r => console.log('  liquor-linked menu items:', r[0]));
  g('SELECT COUNT(*) FROM inventory_items i WHERE i.is_liquor=1 AND NOT EXISTS (SELECT 1 FROM menu_items mi WHERE mi.inventory_item_id=i.id)').forEach(r => console.log('  liquor inv w/o menu item:', r[0]));

  console.log('--- sealed menu items per inv (peg==bottle) ---');
  g(`SELECT COUNT(*) FROM menu_items mi JOIN inventory_items i ON i.id=mi.inventory_item_id
     WHERE i.is_liquor=1 AND mi.peg_size_ml = i.bottle_size_ml`).forEach(r => console.log('  sealed menu rows:', r[0]));

  console.log('--- users cols + rows ---');
  g('PRAGMA table_info(users)').forEach(r => console.log('  col', r[1]));
  g('SELECT * FROM users LIMIT 5').forEach(r => console.log('  ', JSON.stringify(r)));

  console.log('--- bills / last bill date ---');
  g('SELECT COUNT(*), MAX(created_at) FROM bills').forEach(r => console.log('  bills:', r[0], 'last:', r[1]));
  g('SELECT COUNT(*), MAX(created_at) FROM stock_movements').forEach(r => console.log('  movs:', r[0], 'last:', r[1]));
});
