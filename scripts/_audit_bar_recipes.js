const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const DBP = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(DBP));
  const rows = db.exec(`SELECT m.name AS menu, c.name AS cat, ri.quantity, ri.unit,
      ii.name AS material, ii.is_liquor, r.source
    FROM recipes r
    JOIN menu_items m ON m.id = r.menu_item_id
    LEFT JOIN categories c ON c.id = m.category_id
    JOIN recipe_ingredients ri ON ri.recipe_id = r.id
    LEFT JOIN inventory_items ii ON ii.id = ri.inventory_item_id
    WHERE r.is_active = 1`)[0]?.values || [];
  rows.forEach((r) => console.log(r.join(' | ')));
  // also: how many bar menu items have NO inventory link at all (the "needs review" noise)
  const unlinked = db.exec(`SELECT COUNT(*) FROM menu_items m
    LEFT JOIN categories c ON c.id=m.category_id
    WHERE c.item_type='bar' AND m.inventory_item_id IS NULL`)[0]?.values || [];
  console.log('bar menu items with no inventory link:', unlinked[0]?.[0]);
  const unlinkedK = db.exec(`SELECT COUNT(*) FROM menu_items m
    LEFT JOIN categories c ON c.id=m.category_id
    WHERE c.item_type<>'bar' AND m.inventory_item_id IS NULL AND COALESCE(m.recipe_exempt,0)=0`)[0]?.values || [];
  console.log('kitchen items no-link non-exempt:', unlinkedK[0]?.[0]);
  db.close();
});
