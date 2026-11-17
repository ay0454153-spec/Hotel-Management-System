// Verify kitchen-parity features on the 16-Nov backup (has real kitchen stock + negatives).
const fs = require('fs');
const init = require('sql.js');
init().then(SQL => {
  const db = new SQL.Database(fs.readFileSync('C:/Users/sachR/Downloads/hotelbardost-backup_16-11.db'));
  const q = (sql, params = []) => { const st = db.prepare(sql); st.bind(params); const rows = []; while (st.step()) rows.push(st.getAsObject()); st.free(); return rows; };

  // ---- 1) scoped zeroAll WHERE (kitchen, is_liquor=0) ----
  const base = 'is_liquor = ? AND (current_stock <> 0 OR store_stock <> 0 OR counter_stock <> 0)';
  const cnt = (where, p) => q(`SELECT COUNT(*) c FROM inventory_items WHERE ${where}`, p)[0].c;
  console.log('=== scoped zeroAll, kitchen (is_liquor=0) ===');
  console.log('all            :', cnt(base, [0]));
  const cats = q("SELECT category, COUNT(*) c FROM inventory_items WHERE is_liquor=0 GROUP BY category ORDER BY c DESC LIMIT 8");
  cats.forEach(c => console.log(`  cat ${String(c.category).padEnd(16)}:`, cnt(base + ' AND category = ?', [0, c.category]), `/ ${c.c} items`));
  const pick = q("SELECT id FROM inventory_items WHERE is_liquor=0 AND current_stock <> 0 LIMIT 3");
  const ph = pick.map(() => '?').join(',');
  if (pick.length) console.log('items (3 picked) :', cnt(base + ` AND id IN (${ph})`, [0, ...pick.map(r => r.id)]));

  // ---- 2) recipe coverage — available kitchen dishes without an active recipe ----
  console.log('\n=== recipe coverage ===');
  const noRecipe = q(`SELECT m.id, m.name, m.inventory_item_id iid, c.name cat, m.price FROM menu_items m
    LEFT JOIN categories c ON c.id=m.category_id
    LEFT JOIN recipes r ON r.menu_item_id=m.id AND r.is_active=1
    WHERE m.is_available=1 AND COALESCE(c.item_type,'kitchen') <> 'bar' AND r.id IS NULL`);
  const shadowIds = new Set(q(`SELECT DISTINCT mi.inventory_item_id iid FROM menu_items mi
    JOIN categories c ON c.id=mi.category_id WHERE mi.inventory_item_id IS NOT NULL AND COALESCE(c.item_type,'kitchen')<>'bar'`).map(r => r.iid));
  const unmapped = noRecipe.filter(m => !(m.iid && shadowIds.has(m.iid)));
  console.log('avail kitchen dishes w/o recipe :', noRecipe.length);
  console.log('unmapped (not a stock shadow)   :', unmapped.length);
  console.log('first 6:', JSON.stringify(unmapped.slice(0, 6).map(r => `${r.name} (${r.cat})`)));

  // ---- 3) negative + rebuy ----
  console.log('\n=== negative / rebuy ===');
  const neg = q("SELECT COUNT(*) c FROM inventory_items WHERE is_liquor=0 AND current_stock < 0")[0].c;
  console.log('non-liquor negative:', neg);
  const negRows = q("SELECT name, current_stock, unit FROM inventory_items WHERE is_liquor=0 AND current_stock < 0 ORDER BY current_stock LIMIT 8");
  negRows.forEach(r => console.log(`  neg: ${r.name} = ${r.current_stock} ${r.unit}`));
  const rebuy = q("SELECT COUNT(*) c FROM inventory_items WHERE is_liquor=0 AND min_stock_level > 0 AND current_stock <= min_stock_level")[0].c;
  console.log('rebuy candidates (below-min, min>0):', rebuy);

  // ---- 4) movements doc columns exist ----
  const cols = q("PRAGMA table_info(stock_movements)").map(r => r.name);
  console.log('\nmovements cols ok:', ['movement_type','reason','reference_type','quantity','created_at','created_by'].every(c => cols.includes(c)));
  const mid = q("SELECT sm.inventory_item_id id FROM stock_movements sm JOIN inventory_items ii ON ii.id=sm.inventory_item_id WHERE ii.is_liquor=0 LIMIT 1")[0];
  if (mid) {
    const mv = q("SELECT movement_type, reason, quantity, reference_type, created_at FROM stock_movements WHERE inventory_item_id=? ORDER BY created_at DESC LIMIT 3", [mid.id]);
    console.log('sample movements item', mid.id, ':', JSON.stringify(mv));
  }
});
