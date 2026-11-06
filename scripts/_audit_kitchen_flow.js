// Read-only audit of the sarovar client DB — kitchen stock / recipes /
// purchase→expense surfaces. No writes.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const DBP = process.env.HBD_DB ||
  path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');

initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(DBP));
  const q = (s, p = []) => db.exec(s, p)[0]?.values || [];
  const has = (t, c) => {
    const r = db.exec(`PRAGMA table_info(${t})`)[0];
    return !!(r && r.values.some((v) => v[1] === c));
  };
  const show = (title, rows) => {
    console.log('\n=== ' + title + ' ===');
    rows.forEach((r) => console.log('  ' + r.join(' | ')));
  };

  console.log('DB:', DBP);
  show('schema_version', q('SELECT MAX(version) FROM schema_version'));

  show('inventory by is_liquor', q(
    'SELECT is_liquor, COUNT(*) FROM inventory_items GROUP BY is_liquor'));

  show('kitchen inv by unit', q(
    `SELECT COALESCE(unit,'?'), COUNT(*), SUM(bottle_size_ml>0)
     FROM inventory_items WHERE is_liquor=0 GROUP BY unit ORDER BY 2 DESC`));

  show('kitchen inv categories', q(
    `SELECT COALESCE(category,'(none)'), COUNT(*) FROM inventory_items
     WHERE is_liquor=0 GROUP BY category ORDER BY 2 DESC`));

  show('kitchen items w/ bottle_size_ml (sample 20)', q(
    `SELECT name, category, unit, bottle_size_ml, store_stock, cost_per_unit
     FROM inventory_items WHERE is_liquor=0 AND bottle_size_ml>0 LIMIT 20`));

  show('kitchen items w/o bottle_size_ml (sample 20)', q(
    `SELECT name, category, unit, store_stock, cost_per_unit
     FROM inventory_items WHERE is_liquor=0 AND COALESCE(bottle_size_ml,0)=0 LIMIT 20`));

  show('menu_items by cat item_type', q(
    `SELECT COALESCE(c.item_type,'(null cat)'), COUNT(*)
     FROM menu_items m LEFT JOIN categories c ON c.id=m.category_id
     GROUP BY COALESCE(c.item_type,'(null cat)')`));

  show('recipe_exempt counts', q(
    'SELECT COALESCE(recipe_exempt,0), COUNT(*) FROM menu_items GROUP BY COALESCE(recipe_exempt,0)'));

  show('kitchen menu items linked to inventory', q(
    `SELECT COUNT(*) FROM menu_items m LEFT JOIN categories c ON c.id=m.category_id
     WHERE m.inventory_item_id IS NOT NULL AND COALESCE(c.item_type,'x')<>'bar'`));

  show('recipes / ingredients', q(
    'SELECT (SELECT COUNT(*) FROM recipes), (SELECT COUNT(*) FROM recipes WHERE is_active=1), (SELECT COUNT(*) FROM recipe_ingredients)'));

  show('active recipes by menu item type', q(
    `SELECT COALESCE(c.item_type,'?'), COUNT(*) FROM recipes r
     JOIN menu_items m ON m.id=r.menu_item_id
     LEFT JOIN categories c ON c.id=m.category_id
     WHERE r.is_active=1 GROUP BY COALESCE(c.item_type,'?')`));

  show('ingredient targets by is_liquor', q(
    `SELECT COALESCE(ii.is_liquor,'?'), COUNT(*) FROM recipe_ingredients ri
     LEFT JOIN inventory_items ii ON ii.id=ri.inventory_item_id
     GROUP BY COALESCE(ii.is_liquor,'?')`));

  show('expense_categories', q('SELECT id, name, COALESCE(grp,"?") FROM expense_categories ORDER BY name'));

  show('purchases count/total/status', q(
    'SELECT status, COUNT(*), ROUND(SUM(total_amount),2) FROM purchases GROUP BY status'));

  show('purchase_items linked to kitchen items', q(
    `SELECT COUNT(*) FROM purchase_items pi
     JOIN inventory_items ii ON ii.id=pi.inventory_item_id WHERE ii.is_liquor=0`));

  show('expenses count/total', q('SELECT COUNT(*), ROUND(COALESCE(SUM(amount),0),2) FROM expenses'));

  show('staff', q('SELECT COUNT(*) FROM staff'));

  console.log('\ncolumns check:');
  console.log('  purchase_items.stock_type:', has('purchase_items', 'stock_type'));
  console.log('  inventory_items.preferred_supplier_id:', has('inventory_items', 'preferred_supplier_id'));
  console.log('  menu_items.recipe_exempt:', has('menu_items', 'recipe_exempt'));
  console.log('  expenses.purchase_id:', has('expenses', 'purchase_id'));
  db.close();
}).catch((e) => { console.error(e); process.exit(1); });
