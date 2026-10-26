const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

(async () => {
  const dbPath = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(dbPath));
  const q = (s) => {
    try {
      const r = db.exec(s);
      return r.length ? r[0].values.flat().join(' | ') : '(empty)';
    } catch (e) { return 'ERR: ' + e.message; }
  };
  console.log('schema_version:', q('SELECT MAX(version) FROM schema_version'));
  console.log('restaurant:', q("SELECT value FROM settings WHERE key='restaurant_name'"));
  console.log('setup_complete:', q("SELECT value FROM settings WHERE key='setup_complete'"));
  console.log('menu_items:', q('SELECT COUNT(*) FROM menu_items'));
  console.log('menu_item_prices:', q('SELECT COUNT(*) FROM menu_item_prices'));
  console.log('inventory:', q('SELECT COUNT(*) FROM inventory_items'));
  console.log('recipes:', q('SELECT COUNT(*) FROM recipes'));
  console.log('tables:', q('SELECT COUNT(*) FROM tables'));
  console.log('users:', q('SELECT COUNT(*) FROM users'));
  console.log('bills:', q('SELECT COUNT(*) FROM bills'));
  console.log('categories:', q("SELECT DISTINCT COALESCE(category,'(null)') FROM menu_items LIMIT 15"));
  db.close();
})();
