const { getSql, one } = require('../tests/db-helpers');
const { SCHEMA } = require('../database/schema');
const { MIGRATIONS: p1 } = require('../database/phase1_foundation_migrations');
const { RecipeService } = require('../services/stock/RecipeService');

getSql().then(SQL => {
  const db = new SQL.Database();
  db.run(SCHEMA);
  for (const m of p1) m.up(db);
  db.run("INSERT INTO inventory_items (id,name,category,store_stock,unit,is_liquor,purchase_unit,consumption_unit,conversion_qty) VALUES (1,'Old Monk 180ml','Liquor',3600,'ML',1,'bottel','ML',180)");
  db.run("INSERT INTO menu_items (id,name,price,is_available) VALUES (1,'Old Monk (180 Ml)',250,1)");
  const svc = new RecipeService(db);
  svc.upsertRecipe(1, { name: 'Old Monk', ingredients: [{ inventory_item_id: 1, quantity: 1, unit: 'bottel' }] });
  const t = svc.theoreticalConsumption(1, 1);
  console.log('required_qty:', t.ingredients[0].required_qty, '| unit_mismatch:', t.ingredients[0].unit_mismatch, '| stock_unit:', t.ingredients[0].stock_unit);
  svc.consumeForMenuItem(1, 2);
  console.log('after 2 servings store_stock:', one(db, 'SELECT store_stock FROM inventory_items WHERE id=1').store_stock, '(expect 3240)');
});
