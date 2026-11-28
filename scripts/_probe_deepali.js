const initSqlJs = require('sql.js');
const fs = require('fs');
const p = process.env.APPDATA + '\\samindra\\clients\\hotel-deepali\\samindra.db';
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(p));
  const q = (s, b) => { const st = db.prepare(s); st.bind(b||[]); const o=[]; while(st.step()) o.push(st.getAsObject()); st.free(); return o; };
  console.log('USERS:', JSON.stringify(q("SELECT id,name,role FROM users WHERE is_active=1")));
  console.log('TABLES:', q("SELECT COUNT(*) n FROM tables WHERE status!='inactive'")[0].n, 'rows | ledger counts:', JSON.stringify(q("SELECT COALESCE(ledger,0) l, COUNT(*) n FROM tables GROUP BY COALESCE(ledger,0)")));
  console.log('BILLS existing:', JSON.stringify(q("SELECT COUNT(*) n, MAX(id) mx FROM bills")));
  console.log('\nCATS with sellable items:');
  for (const r of q(`SELECT c.id, c.name, COUNT(mi.id) n
    FROM categories c JOIN menu_items mi ON mi.category_id=c.id AND mi.is_available=1 AND mi.price>0
    GROUP BY c.id ORDER BY n DESC`))
    console.log(`  ${r.id} ${r.name}: ${r.n}`);
  console.log('\nSAMPLE items per cat (top4 by price):');
  for (const r of q(`SELECT mi.id, mi.name, mi.price, mi.is_liquor, mi.inventory_item_id, mi.peg_size_ml, c.name cat
    FROM menu_items mi JOIN categories c ON c.id=mi.category_id
    WHERE mi.is_available=1 AND mi.price>0
    ORDER BY c.id, mi.price DESC`)) {
  }
  const cats = q("SELECT DISTINCT category_id FROM menu_items WHERE is_available=1 AND price>0 AND category_id IS NOT NULL");
  for (const c of cats) {
    const its = q(`SELECT mi.id, mi.name, mi.price, mi.is_liquor, mi.inventory_item_id, mi.peg_size_ml, ii.bottle_size_ml, ii.current_stock
      FROM menu_items mi LEFT JOIN inventory_items ii ON ii.id=mi.inventory_item_id
      WHERE mi.category_id=? AND mi.is_available=1 AND mi.price>0 ORDER BY mi.price DESC LIMIT 5`, [c.category_id]);
    console.log(`cat ${c.category_id}:`);
    for (const i of its) console.log(`   ${i.id} ${i.name} ₹${i.price} liq=${i.is_liquor} inv=${i.inventory_item_id} peg=${i.peg_size_ml} btl=${i.bottle_size_ml} stk=${i.current_stock}`);
  }
  console.log('\nSHIFT open:', JSON.stringify(q("SELECT id, opening_time FROM shifts WHERE closing_time IS NULL")));
  console.log('stock_movements cols:', JSON.stringify(q("SELECT name FROM pragma_table_info('stock_movements')").map(r=>r.name)));
  console.log('bills cols:', JSON.stringify(q("SELECT name FROM pragma_table_info('bills')").map(r=>r.name)));
  console.log('payments cols:', JSON.stringify(q("SELECT name FROM pragma_table_info('payments')").map(r=>r.name)));
  console.log('today bills:', JSON.stringify(q("SELECT COUNT(*) n, COALESCE(SUM(grand_total),0) t FROM bills WHERE date(billed_at)=date('now','localtime') AND is_voided=0")));
  console.log('yday bills:', JSON.stringify(q("SELECT COUNT(*) n, COALESCE(SUM(grand_total),0) t FROM bills WHERE date(billed_at)=date('now','localtime','-1 day') AND is_voided=0")));
  db.close();
});
