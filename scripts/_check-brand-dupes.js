// scripts/_check-brand-dupes.js — read-only: do same-brand+same-size liquor
// SKUs already coexist? Normalizes names (strips size tokens + SEAL/PK/1|2
// suffixes is NOT stripped — report both raw and "numbered-variant" groups).
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const key = process.argv[2] || 'hotel-deepali';
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', key, 'samindra.db');
const strip = (s) => String(s || '').toLowerCase()
  .replace(/\(?\d+(?:\.\d+)?\s*ml\)?/g, ' ')
  .replace(/\b(sealed?|pk|pack|parcel|nip|quart?|half|full)\b/g, ' ')
  .replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DB));

  // 1) exact duplicate names at same size (worst case)
  console.log('== EXACT name+size duplicates ==');
  const r1 = db.exec(`SELECT name, bottle_size_ml, COUNT(*) c, GROUP_CONCAT(id) ids
    FROM inventory_items WHERE is_liquor=1 GROUP BY LOWER(name), bottle_size_ml HAVING c>1`);
  (r1[0]?.values || []).forEach(v => console.log('  ', JSON.stringify(v)));
  if (!r1[0]) console.log('   none');

  // 2) normalized-brand collisions at same size (the RS1/RS2 shape)
  const rows = db.exec(`SELECT id, name, display_name, bottle_size_ml, scm_item_code, current_stock, counter_stock
    FROM inventory_items WHERE is_liquor=1`)[0]?.values || [];
  const groups = {};
  for (const [id, name, dn, sz, scm, cur, cnt] of rows) {
    const k = strip(name) + '|' + (sz || '?');
    (groups[k] ||= []).push({ id, name, dn, scm, cur, cnt });
  }
  console.log('\n== normalized brand+size groups with >1 SKU ==');
  let n = 0;
  for (const [k, list] of Object.entries(groups)) {
    if (list.length > 1) { n++; console.log(`  [${k}]`); list.forEach(i => console.log('    ', JSON.stringify(i))); }
  }
  if (!n) console.log('   none — RS1/RS2 pairs do not exist in this DB yet');

  // 3) SCM code duplicates across items
  console.log('\n== same scm_item_code on >1 item ==');
  const r3 = db.exec(`SELECT scm_item_code, COUNT(*) c, GROUP_CONCAT(id||':'||name) items
    FROM inventory_items WHERE scm_item_code IS NOT NULL AND scm_item_code != ''
    GROUP BY scm_item_code HAVING c>1`);
  (r3[0]?.values || []).forEach(v => console.log('  ', JSON.stringify(v)));
  if (!r3[0]) console.log('   none');
  db.close();
})();
