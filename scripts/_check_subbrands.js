const init = require('sql.js');
const fs = require('fs');
(async () => {
  const SQL = await init();
  const db = new SQL.Database(fs.readFileSync(process.env.APPDATA + '\\samindra\\clients\\hotel-deepali\\samindra.db'));
  const q = (sql, p = []) => { const st = db.prepare(sql); st.bind(p); const r = []; while (st.step()) r.push(st.getAsObject()); st.free(); return r; };

  console.log('=== parent shells ===');
  q(`SELECT id, name, display_name, category FROM inventory_items WHERE COALESCE(is_parent_brand,0)=1 ORDER BY name`)
    .forEach(r => console.log(`  #${r.id} ${r.display_name || r.name} [${r.category}]`));

  console.log('=== children with parent_item_id ===');
  q(`SELECT i.id, i.display_name, i.name, i.parent_item_id, p.display_name AS p_disp, p.name AS p_name
     FROM inventory_items i LEFT JOIN inventory_items p ON p.id=i.parent_item_id
     WHERE i.parent_item_id IS NOT NULL ORDER BY i.parent_item_id, i.name LIMIT 50`)
    .forEach(r => console.log(`  #${r.id} ${r.display_name || r.name}  → parent #${r.parent_item_id} ${r.p_disp || r.p_name}`));

  console.log('=== GM items ===');
  q(`SELECT id, name, display_name, parent_item_id, is_parent_brand FROM inventory_items
     WHERE name LIKE 'GM %' OR name LIKE '%Grand Master%' LIMIT 20`)
    .forEach(r => console.log(`  #${r.id} ${r.display_name || r.name} parent=${r.parent_item_id} shell=${r.is_parent_brand}`));
})().catch(e => { console.error(e.message); process.exit(1) });
