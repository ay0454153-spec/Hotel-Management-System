// Brand → SCM reference + repair CSV from the Deepali backup.
// Columns: item_id, brand_name, size_ml, scm_code, mrp, stock, created_at, source_hint, dup_group, action
const fs = require('fs');
const initSqlJs = require('sql.js');
const DBP = 'C:/Users/sachR/Downloads/hotelbardost-backup-1796041897365.db';
const OUT = 'C:/Users/sachR/Downloads/hotelbardost-brand-scm-repair.csv';

const DUP_GROUPS = { 104: 'A', 679: 'A', 229: 'B', 649: 'B', 323: 'C', 610: 'C', 593: 'D', 631: 'D' };

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DBP));
  const all = (q, p = []) => { const s = db.prepare(q); s.bind(p); const r = []; while (s.step()) r.push(s.getAsObject()); s.free(); return r; };

  const items = all(`SELECT id,name,bottle_size_ml,scm_item_code,mrp,cost_per_unit,excise_class,category,current_stock,created_at FROM inventory_items WHERE COALESCE(is_liquor,0)=1 ORDER BY category,name`);

  const esc = v => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const rows = [['item_id','brand_name','size_ml','scm_code','mrp','cost','stock','created_at','excise_class','pos_category','dup_group','action'].join(',')];
  let scmLess = 0, dupRows = 0;
  for (const i of items) {
    const g = DUP_GROUPS[i.id] || '';
    let action = '';
    if (g) { action = 'REVIEW dup group ' + g + ' — confirm true SKU, keep one'; dupRows++; }
    else if (!i.scm_item_code) { action = 'NO SCM — will dup on next TP if name differs'; scmLess++; }
    const src = i.scm_item_code ? '' : '';
    rows.push([i.id, esc(i.name), i.bottle_size_ml || '', i.scm_item_code || '', i.mrp || '', i.cost_per_unit || '',
      i.current_stock || 0, i.created_at || '', i.excise_class || '', esc(i.category), g, action].join(','));
  }
  fs.writeFileSync(OUT, rows.join('\n'), 'utf8');
  console.log('written', OUT, 'rows:', items.length, '| scm-less:', scmLess, '| dup-group rows:', dupRows);

  // scm-less list detail for the reply
  console.log('\n-- SCM-less liquor items (dup risk on TP) --');
  items.filter(i => !i.scm_item_code).forEach(i => console.log(i.id, '|', i.name, '|', i.bottle_size_ml, 'ml | mrp', i.mrp, '| created', i.created_at));
})();
