const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')));
  const rec = db.exec('SELECT menu_item_id FROM recipes');
  const menuIds = new Set(rec.length ? rec[0].values.map((v) => v[0]) : []);
  const food = db.exec(`SELECT m.id, m.name FROM menu_items m JOIN categories c ON c.id=m.category_id WHERE c.item_type='kitchen'`)[0].values;
  const covered = food.filter(([id]) => menuIds.has(id));
  console.log('recipes rows:', menuIds.size);
  console.log('kitchen menu items:', food.length, '| with recipe:', covered.length, '| without:', food.length - covered.length);
  // how many menu items linked to inventory already? food items linked?
  const linked = db.exec(`SELECT m.id FROM menu_items m JOIN categories c ON c.id=m.category_id WHERE c.item_type='kitchen' AND m.inventory_item_id IS NOT NULL`);
  console.log('food items linked to an inventory row:', linked.length ? linked[0].values.length : 0);
  db.close();
})();
