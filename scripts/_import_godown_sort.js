// One-off: add inventory_items.store_sort and populate it from the godown
// workbook's row order (Godawn Stock Nov 2026.xlsx). DB items missing from
// the sheet are slotted right after their closest brand sibling (same stem,
// same bottle size preferred). counter_sort is NOT touched.
const fs = require('fs'), os = require('os'), path = require('path');
const initSqlJs = require('sql.js');
const x = require('xlsx');
const DBP = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'sarovar', 'samindra.db');
const XLSX = 'C:/Users/sachR/Downloads/Godawn Stock Nov 2026.xlsx';

const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
const SIZE = /\b(\d{2,4})\s*(ml|l|litre|liter|ltr)?\b|\b\d+(ml|l)\b/g;
const stemOf = n => norm(n).replace(SIZE, ' ').replace(/\s+/g, ' ').trim();
const sizeOf = n => { const m = norm(n).match(SIZE); return m ? m[m.length - 1].trim() : '' };

const wb = x.readFile(XLSX);
const d = x.utils.sheet_to_json(wb.Sheets['ClosingStock'], { header: 1, defval: '' });
const xRows = []; // {name, xi(1-based), stem, size}
for (let i = 2; i < d.length; i++) {
  const n = String(d[i][0]).trim();
  if (n) xRows.push({ name: n, xi: xRows.length + 1, nrm: norm(n), stem: stemOf(n), size: sizeOf(n) });
}
console.log(`xlsx items: ${xRows.length}`);

initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DBP));
  const cols = db.exec('PRAGMA table_info(inventory_items)')[0].values.map(v => v[1]);
  if (!cols.includes('store_sort')) {
    db.run('ALTER TABLE inventory_items ADD COLUMN store_sort INTEGER');
    console.log('ALTER: store_sort added');
  } else console.log('store_sort already present');
  try { db.run('CREATE INDEX IF NOT EXISTS idx_inventory_store_sort ON inventory_items(store_sort)') } catch (_) {}

  const items = db.exec("SELECT id, name, is_liquor FROM inventory_items")[0].values
    .map(v => ({ id: v[0], name: v[1], liquor: v[2], nrm: norm(v[1]), stem: stemOf(v[1]), size: sizeOf(v[1]) }));

  // 1) exact-name xlsx matches → xi*10
  const byNorm = new Map(items.map(i => [i.nrm, i]));
  let matched = 0; const taken = new Set(); const updates = [];
  const dbMatchedX = new Map(); // xlsxRow -> db item
  for (const xr of xRows) {
    let it = byNorm.get(xr.nrm);
    if (!it) { // sloppy: allow '&'-free / minor spacing differences via stem+size
      it = items.find(i => i.stem === xr.stem && i.size === xr.size && !taken.has(i.id));
    }
    if (it) {
      taken.add(it.id); matched++; dbMatchedX.set(xr.xi, it);
      updates.push([xr.xi * 10, it.id]);
    }
  }
  console.log(`matched: ${matched}/${xRows.length}`);
  const unmatched = xRows.filter(xr => !dbMatchedX.has(xr.xi));
  unmatched.forEach(xr => console.log(`  xlsx-only (no DB row): '${xr.name}'`));

  // 2) DB liquor items with no xlsx row → slot after closest brand sibling
  const dbOnly = items.filter(i => i.liquor === 1 && !taken.has(i.id));
  const sortAt = new Map(updates.map(u => [u[1], u[0]]));
  // map xlsx sort value -> position so we can offset inside the 10-gap
  const gapUsed = {}; // base sort -> max offset used
  const slotAfter = (it) => {
    // candidates: xlsx rows whose stem shares the item's FIRST stem token
    const tok = it.stem.split(' ')[0];
    if (!tok) return null;
    const cands = xRows.filter(xr => dbMatchedX.has(xr.xi) && (xr.stem === it.stem || xr.stem.split(' ')[0] === tok));
    if (!cands.length) return null;
    // prefer same bottle size, else same stem, then last in sheet order
    const sameSize = cands.filter(c => c.size === it.size);
    const sameStem = (sameSize.length ? sameSize : cands).filter(c => c.stem === it.stem);
    const pool = sameStem.length ? sameStem : (sameSize.length ? sameSize : cands);
    const best = pool[pool.length - 1];
    const base = best.xi * 10;
    gapUsed[base] = (gapUsed[base] || 0) + 1;
    return base + gapUsed[base];
  };
  const tailStart = (xRows.length + 2) * 10;
  let tailN = 0;
  for (const it of dbOnly) {
    const s = slotAfter(it);
    if (s) { updates.push([s, it.id]); console.log(`  slotted '${it.name}' → ${s}`); }
    else { updates.push([tailStart + (tailN++ * 10), it.id]); console.log(`  tail '${it.name}' → ${tailStart + (tailN - 1) * 10}`); }
  }

  const up = db.prepare('UPDATE inventory_items SET store_sort=? WHERE id=?');
  db.run('BEGIN');
  try { for (const [s, id] of updates) up.run([s, id]); db.run('COMMIT'); }
  catch (e) { db.run('ROLLBACK'); throw e }
  up.free();
  fs.writeFileSync(DBP, Buffer.from(db.export()));
  console.log(`wrote ${updates.length} store_sort values → ${DBP}`);
  db.close();
}).catch(e => { console.error('ERR', e); process.exit(1) });
