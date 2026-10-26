// Part 2: cost/mrp on kitchen items + source-file cross-check for missing non-liquor items
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')));
  const all = (s, p = []) => { try { const r = db.exec(s, p); return r.length ? r[0].values : []; } catch (e) { return [['ERR', e.message]]; } };

  console.log('=== kitchen items: cost/mrp/unit ===');
  for (const r of all(`SELECT id,name,category,COALESCE(cost_per_unit,'NULL'),COALESCE(mrp,'NULL'),COALESCE(unit,'NULL'),COALESCE(purchase_unit,'NULL') FROM inventory_items WHERE is_liquor=0 ORDER BY id`)) console.log(' ', JSON.stringify(r));

  console.log('=== beer items count check: Tuborg Classic 650 row ===');
  for (const r of all(`SELECT id,name,category,is_liquor,excise_class,bottle_size_ml,cost_per_unit,mrp FROM inventory_items WHERE id=247 OR name LIKE 'Tuborg%'`)) console.log(' ', JSON.stringify(r));

  console.log('=== price CSV non-food sample ===');
  const csv = fs.readFileSync(String.raw`C:\Users\sachR\Downloads\Item_AreawisePrice_99722.csv`, 'utf8');
  const lines = csv.split(/\r?\n/);
  console.log('csv header:', lines[0]);
  console.log('csv lines:', lines.length);
  // find snack / cigarette / water / soda / tuborg rows
  const pats = [/snack/i, /cigar/i, /soda/i, /water|kinley/i, /tuborg/i, /sprite/i, /glass/i, /breakage/i];
  const seen = new Set();
  for (const ln of lines) {
    if (pats.some((p) => p.test(ln)) && !seen.has(ln)) { seen.add(ln); console.log(' ', ln.slice(0, 160)); }
  }
  db.close();
})();
