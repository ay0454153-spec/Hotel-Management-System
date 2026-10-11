// Dup-signature simulation — what would a tightened write-guard block/flag?
// Compares: (norm name + cat) vs (norm name + cat + peg_size + inv_id).
// The difference = legitimate variations that a naive guard would KILL.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db');

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  const db = new SQL.Database(fs.readFileSync(DB));
  const q = s => { const p = db.prepare(s); const r = []; while (p.step()) r.push(p.getAsObject()); p.free(); return r; };
  const norm = n => (n || '').toLowerCase().replace(/[^a-z0-9]/g, '');

  const items = q(`SELECT id, name, category_id, peg_size_ml, inventory_item_id, is_available, price FROM menu_items`);

  // GROUP 1: same normalized name + same category  (what a STRICT guard sees)
  const byNameCat = new Map();
  for (const i of items) {
    const k = `${norm(i.name)}|${i.category_id ?? 'null'}`;
    (byNameCat.get(k) ?? byNameCat.set(k, []).get(k)).push(i);
  }

  // GROUP 2: same normalized name + cat + peg_size_ml + inventory_item_id
  // (true double-entry — identical kind row)
  const byStrict = new Map();
  for (const i of items) {
    const k = `${norm(i.name)}|${i.category_id ?? 'null'}|${i.peg_size_ml ?? ''}|${i.inventory_item_id ?? ''}`;
    (byStrict.get(k) ?? byStrict.set(k, []).get(k)).push(i);
  }

  console.log('=== LEGIT VARIATIONS a naive name+cat guard would WRONGLY block ===');
  console.log('(same name+cat but DIFFERENT peg size or inventory SKU)\n');
  let legitGroups = 0, legitRows = 0;
  for (const [k, v] of byNameCat) {
    if (v.length < 2) continue;
    const kinds = new Set(v.map(i => `${i.peg_size_ml ?? ''}|${i.inventory_item_id ?? ''}`));
    if (kinds.size > 1) {
      legitGroups++; legitRows += v.length;
      if (legitGroups <= 30) {
        console.log(`  "${v[0].name}" cat=${v[0].category_id}:`);
        v.forEach(i => console.log(`    id${i.id} peg=${i.peg_size_ml ?? '-'} inv=${i.inventory_item_id ?? '-'} avail=${i.is_available} ₹${i.price}`));
      }
    }
  }
  console.log(`\n  TOTAL: ${legitGroups} name-groups, ${legitRows} rows that MUST stay writable`);

  console.log('\n=== TRUE DUPES (same name+cat+size+SKU — identical kind) ===');
  let trueGroups = 0;
  for (const [, v] of byStrict) {
    if (v.length < 2) continue;
    trueGroups++;
    console.log(`  "${v[0].name}" cat=${v[0].category_id} peg=${v[0].peg_size_ml ?? '-'} inv=${v[0].inventory_item_id ?? '-'}  x${v.length}  ids=${v.map(i => i.id).join(',')}`);
  }
  if (!trueGroups) console.log('  none');

  console.log('\n=== MULTI-SIZE SEALED ROWS (same name+cat, different SKU — addBatch pattern) ===');
  let sealed = 0;
  for (const [, v] of byNameCat) {
    const sealedRows = v.filter(i => !i.peg_size_ml && i.inventory_item_id);
    if (sealedRows.length > 1) {
      sealed++;
      if (sealed <= 15) console.log(`  "${v[0].name}" cat=${v[0].category_id}: ${sealedRows.map(i => `id${i.id}(inv${i.inventory_item_id})`).join(' ')}`);
    }
  }
  console.log(`  ${sealed} same-name sealed groups — my addBatch guard SKIPS these (would break multi-size minting!)`);

  console.log('\n=== PEG-SIZE LADDERS (same name+cat, different peg_size_ml — legit) ===');
  let pegs = 0;
  for (const [, v] of byNameCat) {
    const sizes = new Set(v.filter(i => i.peg_size_ml).map(i => i.peg_size_ml));
    if (sizes.size > 1) pegs++;
  }
  console.log(`  ${pegs} name-groups have multiple peg sizes — digits must stay in the key`);

  db.close();
})();
