// Read-only: compare "Godawn Stock Nov 2026.xlsx" row order vs live
// inventory_items.counter_sort on the sarovar DB. Audit only — no writes.
const fs = require('fs'), os = require('os'), path = require('path');
const initSqlJs = require('sql.js');
const x = require('xlsx');
const w = x.readFile('C:/Users/sachR/Downloads/Godawn Stock Nov 2026.xlsx');
const d = x.utils.sheet_to_json(w.Sheets['ClosingStock'], { header: 1, defval: '' });
const xNames = [];
for (let i = 2; i < d.length; i++) { const n = String(d[i][0]).trim(); if (n) xNames.push(n); }

initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'sarovar', 'samindra.db')));
  const q = s => { const r = db.exec(s); return r.length ? r[0].values : [] };
  const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');

  console.log('counter_sort populated:', q('SELECT COUNT(*) FROM inventory_items WHERE counter_sort>0')[0][0]);
  console.log('total inventory_items:', q('SELECT COUNT(*) FROM inventory_items')[0][0]);
  console.log('liquor items:', q('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1')[0][0]);
  console.log('liquor with counter_sort>0:', q('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1 AND counter_sort>0')[0][0]);
  // any other sort-ish columns
  const cols = db.exec('PRAGMA table_info(inventory_items)')[0].values.map(v => v[1]);
  console.log('inventory_items cols:', cols.join(', '));

  const rows = q('SELECT name, counter_sort, category FROM inventory_items ORDER BY (counter_sort IS NULL OR counter_sort=0), counter_sort, name');
  const byNorm = new Map(rows.map(r => [norm(r[0]), r[1]]));
  const dbNormSet = new Set(rows.map(r => norm(r[0])));

  // xlsx order vs counter_sort sequence
  const matched = xNames.map((n, i) => ({ n, xi: i + 1, cs: byNorm.get(norm(n)) })).filter(p => p.cs !== undefined);
  let prev = 0, inOrder = 0; const diffs = [];
  for (const p of matched) {
    if (p.cs > prev) { inOrder++; prev = p.cs }
    else { diffs.push(`xlsx#${p.xi} '${p.n}' cs=${p.cs} (prev ${prev})`) }
  }
  console.log(`\nxlsx rows: ${xNames.length} | matched DB: ${matched.length}`);
  console.log(`in-sequence vs counter_sort: ${inOrder} | out-of-sequence: ${diffs.length}`);
  diffs.slice(0, 40).forEach(s => console.log('  ' + s));

  // xlsx names NOT in db
  const missing = xNames.filter(n => !dbNormSet.has(norm(n)));
  console.log(`\nxlsx names not in DB (${missing.length}):`); missing.forEach(n => console.log('  ' + n));

  // DB items with counter_sort that are NOT in the xlsx
  const xSet = new Set(xNames.map(norm));
  const dbOnly = rows.filter(r => r[1] > 0 && !xSet.has(norm(r[0])));
  console.log(`\nDB counter_sort items absent from xlsx (${dbOnly.length}):`);
  dbOnly.slice(0, 40).forEach(r => console.log(`  cs=${r[1]} '${r[0]}' [${r[2]}]`));

  // DB items with NO counter_sort (unordered tail)
  const noSort = rows.filter(r => !(r[1] > 0));
  console.log(`\nDB items with no counter_sort (${noSort.length}):`);
  noSort.slice(0, 40).forEach(r => console.log(`  '${r[0]}' [${r[2]}]`));
  db.close();
}).catch(e => { console.error('ERR', e); process.exit(1) });
