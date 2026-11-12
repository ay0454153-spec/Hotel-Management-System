// Add 'J&B 200' inventory row (xlsx#325, godown tail) — fields copied from
// the J&B 750 sibling; store_sort = 3250 keeps its register position.
const fs = require('fs'), os = require('os'), path = require('path');
const initSqlJs = require('sql.js');
const D = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'sarovar', 'samindra.db');

initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(D));
  const q = s => { const r = db.exec(s); return r.length ? r[0].values : [] };

  // dup guard — J&B / JB variants
  for (const v of q("SELECT id,name,counter_sort,store_sort FROM inventory_items WHERE LOWER(name) LIKE '%j%b%' AND (LOWER(name) LIKE '%200%' OR LOWER(name) LIKE '%j b%' OR LOWER(name) LIKE '%j&b%')")) {
    console.log('existing-ish:', v.join(' | '));
  }
  const exact = q("SELECT id FROM inventory_items WHERE LOWER(name)=LOWER('J&B 200')");
  if (exact.length) { console.log('already exists id', exact[0][0]); db.close(); return }

  const sib = q("SELECT category, unit, is_liquor, excise_class, origin, cost_per_unit, mrp, case_size, abv_percent, preferred_supplier_id, counter_par, store_par FROM inventory_items WHERE name='J&b 750'")[0];
  if (!sib) { console.log('no J&b 750 sibling found'); db.close(); return }
  console.log('sibling fields:', sib.join(' | '));

  const stmt = db.prepare(`INSERT INTO inventory_items
    (name, category, unit, is_liquor, bottle_size_ml, excise_class, origin, cost_per_unit, mrp, case_size, abv_percent, preferred_supplier_id, counter_par, store_par, current_stock, store_stock, counter_stock, min_stock_level, store_sort)
    VALUES ('J&B 200', ?, ?, ?, 200, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 3250)`);
  stmt.run(sib);
  stmt.free();
  const nid = q('SELECT last_insert_rowid()')[0][0];
  fs.writeFileSync(D, Buffer.from(db.export()));
  console.log('inserted id', nid, '| store_sort 3250');
  const chk = db.exec("SELECT name, store_sort FROM inventory_items WHERE store_sort>=3250 ORDER BY store_sort")[0];
  if (chk) chk.values.forEach(v => console.log(v.join(' | ')));
  db.close();
}).catch(e => { console.error('ERR', e); process.exit(1) });
