// Read-only: barcode distribution — family-shared vs conflicting, sealed vs peg.
const fs = require('fs'), os = require('os'), path = require('path');
const initSqlJs = require('sql.js');
const D = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'sarovar', 'samindra.db');
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(D));
  const q = s => { const r = db.exec(s); return r.length ? r[0].values : [] };

  const rows = q(`SELECT mi.id, mi.name, mi.barcode, mi.peg_size_ml, mi.inventory_item_id, mi.is_available
    FROM menu_items mi WHERE mi.barcode IS NOT NULL AND mi.barcode != '' ORDER BY mi.barcode`);
  console.log(`menu items with barcode: ${rows.length}`);

  const byBc = new Map();
  for (const r of rows) { const k = String(r[2]); if (!byBc.has(k)) byBc.set(k, []); byBc.get(k).push(r) }
  let fam = 0, conflict = 0, single = 0;
  const conflicts = [], families = [];
  for (const [bc, g] of byBc) {
    const invs = new Set(g.map(r => r[4]));
    if (g.length === 1) single++;
    else if (invs.size === 1) { fam++; families.push([bc, g.length, g.map(r => r[1]).join(', ')]) }
    else { conflict++; conflicts.push([bc, g.map(r => `${r[1]}(inv ${r[4]})`).join(', ')]) }
  }
  console.log(`unique barcodes: ${byBc.size} | single-item: ${single} | family-shared: ${fam} | CONFLICTING (different SKUs): ${conflict}`);
  console.log('\nfamily-shared (one barcode → peg ladder):');
  families.forEach(f => console.log(`  ${f[0]} ×${f[1]}: ${f[2]}`));
  console.log('\nconflicts (same barcode on DIFFERENT inventory items — must fix):');
  conflicts.forEach(c => console.log(`  ${c[0]}: ${c[1]}`));

  console.log('\non inventory_items:');
  const iv = q(`SELECT id, name, barcode FROM inventory_items WHERE barcode IS NOT NULL AND barcode != ''`);
  console.log(`  ${iv.length} rows`);
  iv.forEach(v => console.log(`  ${v[0]} | ${v[1]} | ${v[2]}`));
  db.close();
}).catch(e => { console.error('ERR', e); process.exit(1) });
