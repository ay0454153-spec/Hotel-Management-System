const fs = require('fs');
const init = require('sql.js');
init().then(SQL => {
  const db = new SQL.Database(fs.readFileSync('C:/Users/sachR/Downloads/hotelbardost-backup-1794905287062-stocked.db'));
  const g = (s) => { const r = db.exec(s); return r.length ? r[0].values : []; };
  console.log('--- sibling origins ---');
  g("SELECT id,name,excise_class,origin FROM inventory_items WHERE name LIKE '%OAKSMITH%' OR name LIKE '%Romanov%' OR name LIKE '%BULLET%'").forEach(r => console.log(' ', r.join(' | ')));
  console.log('--- origin distribution per excise category ---');
  g("SELECT category, origin, COUNT(*) FROM inventory_items WHERE is_liquor=1 GROUP BY category, origin ORDER BY category, COUNT(*) DESC").forEach(r => console.log(' ', r.join(' | ')));
});
