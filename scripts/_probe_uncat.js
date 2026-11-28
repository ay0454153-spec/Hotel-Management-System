const initSqlJs = require('sql.js');
const fs = require('fs');
const p = process.env.APPDATA + '\\samindra\\clients\\hotel-deepali\\samindra.db';
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(p));
  const q = (s, b) => { const st = db.prepare(s); st.bind(b||[]); const o=[]; while(st.step()) o.push(st.getAsObject()); st.free(); return o; };
  console.log('CATEGORIES:');
  for (const c of q('SELECT id, name, icon, sort_order, item_type, print_kot, print_bar FROM categories ORDER BY sort_order, name'))
    console.log(`  ${c.id} ${c.name}  type=${c.item_type} kot=${c.print_kot} bar=${c.print_bar} sort=${c.sort_order}`);
  console.log('\nmenu_items NULL cat:', JSON.stringify(q("SELECT COUNT(*) n FROM menu_items WHERE category_id IS NULL")));
  console.log('menu_items dangling cat:', JSON.stringify(q("SELECT COUNT(*) n FROM menu_items mi WHERE mi.category_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM categories c WHERE c.id=mi.category_id)")));
  console.log('\nsold item_names NOT in menu_items (custom/renamed):');
  for (const r of q(`SELECT oi.item_name, SUM(oi.quantity) qty, SUM(oi.quantity*oi.unit_price) rev
    FROM order_items oi JOIN orders o ON oi.order_id=o.id
    WHERE o.status='paid' AND NOT EXISTS (SELECT 1 FROM menu_items mi WHERE mi.name=oi.item_name)
    GROUP BY oi.item_name ORDER BY rev DESC LIMIT 20`))
    console.log(`  ${r.item_name}  qty=${r.qty} ₹${r.rev}`);
  console.log('\nsold rows w/ NULL-menu item names count:', JSON.stringify(q(`SELECT COUNT(*) n FROM order_items oi JOIN orders o ON oi.order_id=o.id WHERE o.status='paid' AND NOT EXISTS (SELECT 1 FROM menu_items mi WHERE mi.name=oi.item_name)`)));
  console.log('\nmenu items w/ NULL category sold:', JSON.stringify(q(`SELECT COUNT(*) n FROM order_items oi JOIN orders o ON oi.order_id=o.id JOIN menu_items mi ON mi.name=oi.item_name WHERE o.status='paid' AND mi.category_id IS NULL`)));
  db.close();
});
