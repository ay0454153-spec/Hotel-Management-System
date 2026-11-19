const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const dbPath = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-rajdhani', 'samindra.db');

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(dbPath));
  const q = (s) => { const r = db.exec(s); return r.length ? r[0].values : []; };
  const one = (s) => { const v = q(s); return v.length ? v[0][0] : null; };

  console.log('kitchen menu items:', one('SELECT COUNT(*) FROM menu_items WHERE category_id=1'));
  console.log('marathi-named items:', one("SELECT COUNT(*) FROM menu_items WHERE name LIKE '%' || char(2310) || '%' OR instr(name, 'ड') > 0"));
  console.log('--- dev menu items NOT linked to inventory ---');
  for (const r of q('SELECT name, price, category_id FROM menu_items WHERE inventory_item_id IS NULL ORDER BY category_id, name')) console.log('  ' + r.join(' | '));
  console.log('--- dev zero-price menu ---');
  for (const r of q('SELECT name, category_id FROM menu_items WHERE price = 0 OR price IS NULL ORDER BY category_id')) console.log('  ' + r.join(' | '));
  console.log('--- dev menu items WITH inventory link, sample prices ---');
  for (const r of q('SELECT name, price FROM menu_items WHERE inventory_item_id IS NOT NULL ORDER BY name LIMIT 25')) console.log('  ' + r.join(' | '));
})();
