const fs = require('fs'), os = require('os'), path = require('path');
(async () => {
  const SQL = await require('sql.js')();
  const db = new SQL.Database(fs.readFileSync(path.join(os.tmpdir(), 'sarovar-audit-copy.db')));
  const t = (n) => { const s = db.prepare('PRAGMA table_info(' + n + ')'); const o = []; while (s.step()) o.push(s.getAsObject().name); s.free(); return o; };
  const s = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name");
  const tbls = []; while (s.step()) tbls.push(s.getAsObject().name); s.free();
  console.log('TABLES:', tbls.join(', '));
  for (const n of ['recipes', 'recipe_ingredients', 'menu_items', 'inventory_items', 'menu_item_prices']) {
    if (tbls.includes(n)) console.log('\n' + n + ':', t(n).join(', '));
  }
})();
