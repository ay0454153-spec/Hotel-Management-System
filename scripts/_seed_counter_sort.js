// _seed_counter_sort.js — map the client's recipe-sheet brand sequence onto
// inventory_items.counter_sort. Reads the base-name column (index 6) of the
// recipe xlsx in file order; each matched inventory row gets counter_sort =
// file position (1-based, *10 to leave gaps for future inserts).
//
// Usage: node scripts/_seed_counter_sort.js <dbPath> <xlsxPath> [--write]
//   Default is DRY-RUN — prints the match report only.
const path = require('path');
const fs = require('fs');
const initSqlJs = require('sql.js');
const XLSX = require('xlsx');

const [dbPath, xlsxPath] = process.argv.slice(2);
const WRITE = process.argv.includes('--write');
if (!dbPath || !xlsxPath) {
  console.log('usage: node scripts/_seed_counter_sort.js <dbPath> <xlsxPath> [--write]');
  process.exit(1);
}

// Normalize a display/base name for matching — case, punctuation and the ml
// tail vary between the sheet and the catalogue ("Old Cask 750" == "OLD CASK 750ML").
const norm = (s) => String(s || '')
  .toLowerCase()
  .replace(/[()]/g, ' ')
  .replace(/ml\b/g, '')
  .replace(/[^\p{L}\p{N} ]/gu, '')
  .replace(/\s+/g, ' ')
  .trim();
// Base name without the size tail — "smirnoff lime 750" -> "smirnoff lime".
const base = (s) => norm(s).replace(/\s+\d+$/, '').trim();

const wb = XLSX.readFile(xlsxPath);
const sheet = wb.Sheets[wb.SheetNames[0]];
const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
const fileOrder = [];           // [{seq, name, base}]
const seenBase = new Set();
for (const r of rows) {
  const raw = String(r[6] || '').trim();
  if (!raw || raw === 'RawMaterial') continue;
  const b = base(raw);
  if (!b || seenBase.has(b)) continue;
  seenBase.add(b);
  fileOrder.push({ seq: fileOrder.length + 1, name: raw, base: b });
}
console.log(`file: ${fileOrder.length} unique base items`);

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(dbPath));
  const hasCol = db.exec("SELECT 1 FROM pragma_table_info('inventory_items') WHERE name='counter_sort'")[0];
  if (!hasCol) db.run('ALTER TABLE inventory_items ADD COLUMN counter_sort INTEGER DEFAULT NULL');

  const items = db.exec("SELECT id, name, display_name, is_liquor FROM inventory_items")[0]
    .values.map(([id, name, display_name, is_liquor]) => ({ id, name, display_name, is_liquor }));

  // Map: normalized name -> {seq} from the sheet. Both the full name and the
  // base name are candidates — a DB item may be named with or without size.
  const match = (it) => {
    const cands = [norm(it.name), base(it.name), norm(it.display_name), base(it.display_name)]
      .filter(Boolean);
    for (const c of cands) {
      const hit = fileOrder.find((f) => f.base === c || norm(f.name) === c);
      if (hit) return hit;
    }
    // Same base brand exists in file ("old cask 90" vs file's "old cask" sizes)
    const b = base(it.name) || base(it.display_name);
    const fam = fileOrder.filter((f) => f.base === b || f.base.startsWith(b + ' ') || b.startsWith(f.base + ' '));
    return fam.length ? fam[0] : null;
  };

  let matched = 0; const unmatched = []; const updates = [];
  for (const it of items) {
    if (!it.is_liquor) continue;
    const hit = match(it);
    if (hit) { matched++; updates.push([hit.seq * 10, it.id]); }
    else unmatched.push(it.name);
  }
  console.log(`inventory liquor items: ${items.filter(i => i.is_liquor).length} | matched: ${matched} | unmatched: ${unmatched.length}`);
  if (unmatched.length) console.log('UNMATCHED:', unmatched.join(' | '));

  if (WRITE) {
    const up = db.prepare('UPDATE inventory_items SET counter_sort = ? WHERE id = ?');
    updates.forEach(([s, id]) => up.run([s, id]));
    up.free();
    // Daily register follows catalogue sort_order when counter_sort is absent;
    // renumber the catalogue to the same sequence so both paths agree.
    db.run(`UPDATE daily_register_items SET sort_order = (
      SELECT COALESCE(i.counter_sort, 999999) FROM inventory_items i
      WHERE i.id = daily_register_items.inventory_item_id)`);
    fs.writeFileSync(dbPath, Buffer.from(db.export()));
    console.log('WROTE', dbPath);
  } else {
    console.log('DRY RUN — pass --write to apply');
  }
  db.close();
})().catch((e) => { console.error(e); process.exit(1); });
