const initSqlJs = require('sql.js');
const fs = require('fs');
const p = process.env.APPDATA + '\\samindra\\clients\\hotel-deepali\\samindra.db';
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(p));
  const q = (s, b) => { const st = db.prepare(s); st.bind(b||[]); const o=[]; while(st.step()) o.push(st.getAsObject()); st.free(); return o; };
  console.log('menu_items category cols:', JSON.stringify(q("SELECT name FROM pragma_table_info('menu_items')").map(r=>r.name).filter(n=>n.toLowerCase().includes('cat'))));
  // sibling disagreement: menu items sharing inventory_item_id but different categories
  const rows = q(`SELECT mi.id, mi.name mi_name, mi.category_id, c.name cat, mi.inventory_item_id inv, ii.name inv_name, ii.category inv_cat, ii.excise_class
    FROM menu_items mi LEFT JOIN categories c ON c.id=mi.category_id LEFT JOIN inventory_items ii ON ii.id=mi.inventory_item_id
    WHERE mi.inventory_item_id IS NOT NULL AND mi.is_available=1`);
  const byInv = {};
  for (const r of rows) (byInv[r.inv] ||= []).push(r);
  console.log('\nSIBLING DISAGREEMENTS (same bottle, different menu category):');
  for (const [inv, list] of Object.entries(byInv)) {
    const cats = [...new Set(list.map(r => r.cat))];
    if (cats.length > 1) {
      const dom = Object.entries(list.reduce((a,r)=>(a[r.cat]=(a[r.cat]||0)+1,a),{})).sort((a,b)=>b[1]-a[1])[0][0];
      console.log(`  inv ${inv} ${list[0].inv_name} (invcat=${list[0].inv_cat}, class=${list[0].excise_class}) → dominant: ${dom}`);
      for (const r of list) console.log(`     ${r.id} ${r.mi_name}  [${r.cat}]${r.cat===dom?'':'  ← ODD'}`);
    }
  }
  // inventory.category text vs categories.name mismatch for ALL available items (cat name-based)
  console.log('\nINVENTORY-CAT vs MENU-CAT mismatches (name-based, top 40):');
  let n=0;
  for (const r of q(`SELECT mi.id, mi.name mi_name, c.name cat, ii.category inv_cat, ii.name inv_name
    FROM menu_items mi JOIN categories c ON c.id=mi.category_id JOIN inventory_items ii ON ii.id=mi.inventory_item_id
    WHERE mi.is_available=1 AND ii.category IS NOT NULL AND TRIM(ii.category) != '' AND LOWER(TRIM(ii.category)) != LOWER(TRIM(c.name)) ORDER BY mi.id`)){
    if (n++<40) console.log(`   ${r.id} ${r.mi_name}  menu[${r.cat}]  inv[${r.inv_cat}] (${r.inv_name})`);
  }
  console.log('  total:', n);
  db.close();
});
