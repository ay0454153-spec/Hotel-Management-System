// Re-apply excise classification backfill.
// Usage: node _backfill-excise.js          (dry run)
//        node _backfill-excise.js --apply  (writes to DB, creates backup first)
// IMPORTANT: run with the app CLOSED — sql.js holds the DB in memory and a
// running app will overwrite this file on its next save.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const DB = path.join(process.env.APPDATA, 'samindra', 'samindra.db');
const APPLY = process.argv.includes('--apply');

// category -> excise_class (null = leave unclassified, pending client decision)
const CAT_CLASS = {
  'whisky': 'spirits', 'vodka': 'spirits', 'rum': 'spirits', 'gin': 'spirits',
  'brandy': 'spirits', 'scotch': 'spirits', 'liquor': 'spirits',
  'wine': 'wine', 'wines': 'wine',
  'strong beer': 'fermented', 'beer': 'fermented',
  'mild beer': 'mild',
  'breezer': 'mild',
};

// category merges (display cleanup)
const CAT_MERGE = { 'wine': 'Wines', 'beer': 'Strong Beer' };

// name-based overrides for miscategorized items (checked before category map)
function nameOverride(name) {
  const n = name.toLowerCase();
  if (/breezer/.test(n)) return { cat: 'Breezer', cls: 'mild' };
  if (/brandy/.test(n)) return { cat: 'Brandy', cls: 'spirits' };
  if (/\brum\b/.test(n)) return { cat: 'Rum', cls: 'spirits' };
  if (/\bgin\b/.test(n)) return { cat: 'Gin', cls: 'spirits' };
  return null;
}

// foreign-sounding brands — flagged for manual origin review (default 'im')
const IMPORTED_HINT = /absolut|jameson|ballantine|chivas|cutty sark|jim beam|j w |red label|black & white|black dog|teachers|smirnoff|corona|hoegaarden|fosters|amstel|becks|bacardi|william lawson|100 piper|vat 69|green label|oaksmith|iconiq/i;

initSqlJs({ locateFile: f => path.join('node_modules', 'sql.js', 'dist', f) }).then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB));
  const rows = db.exec("SELECT id, name, category, excise_class, origin, bottle_size_ml FROM inventory_items WHERE is_liquor=1");
  if (!rows.length) { console.log('no liquor items'); return; }
  const cols = rows[0].columns;
  const items = rows[0].values.map(v => Object.fromEntries(cols.map((c, i) => [c, v[i]])));

  const updates = [];
  const review = [];
  for (const it of items) {
    const ov = nameOverride(it.name || '');
    const catKey = (it.category || '').toLowerCase().trim();
    const cls = ov ? ov.cls : (CAT_CLASS[catKey] ?? null);
    const newCat = ov ? ov.cat : (CAT_MERGE[catKey] || it.category);
    const sizeM = (it.name || '').match(/(\d+)\s*ml/i);
    const newSize = it.bottle_size_ml || (sizeM ? parseInt(sizeM[1], 10) : null);
    const origin = 'im';

    const changed = it.excise_class !== cls || it.category !== newCat
      || it.origin !== origin || (newSize && it.bottle_size_ml !== newSize);
    if (changed) updates.push({ id: it.id, name: it.name, cls, cat: newCat, origin, size: newSize, old: it });
    if (IMPORTED_HINT.test(it.name || '')) review.push(it.name);
  }

  console.log(`items: ${items.length}, to update: ${updates.length}`);
  const byCls = {};
  updates.forEach(u => { byCls[u.cls || 'unclassified'] = (byCls[u.cls || 'unclassified'] || 0) + 1; });
  console.log('by class:', JSON.stringify(byCls));
  console.log('\n--- sample updates ---');
  updates.slice(0, 15).forEach(u => console.log(`  ${u.name}: ${u.old.category}/${u.old.excise_class} -> ${u.cat}/${u.cls} size=${u.size}`));
  console.log('\n--- review origin (defaulted im) ---');
  review.forEach(n => console.log('  ' + n));

  if (!APPLY) { console.log('\nDRY RUN — pass --apply to write'); db.close(); return; }

  const bak = DB.replace('.db', `-pre-backfill2-${Date.now()}.db`);
  fs.copyFileSync(DB, bak);
  console.log('\nbackup:', bak);

  const stmt = db.prepare('UPDATE inventory_items SET excise_class=?, origin=?, category=?, bottle_size_ml=? WHERE id=?');
  for (const u of updates) stmt.run([u.cls, u.origin, u.cat, u.size, u.id]);
  stmt.free();
  fs.writeFileSync(DB, Buffer.from(db.export()));
  db.close();
  console.log('applied:', updates.length);
}).catch(e => { console.error('FAIL:', e.message); process.exit(1); });
