// Fuzzy duplicate audit — normalized-name twins, legacy-Liquor shadow rows.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db');

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  const db = new SQL.Database(fs.readFileSync(DB));
  const q = s => { const p = db.prepare(s); const r = []; while (p.step()) r.push(p.getAsObject()); p.free(); return r; };
  const norm = n => (n || '').toLowerCase().replace(/[^a-z0-9]/g, '');

  const items = q(`SELECT mi.id, mi.name, mi.is_available, mi.category_id, c.name cat
                   FROM menu_items mi LEFT JOIN categories c ON mi.category_id = c.id`);
  const map = new Map();
  for (const i of items) { const k = norm(i.name); if (!map.has(k)) map.set(k, []); map.get(k).push(i); }

  console.log('=== FUZZY DUPES (normalized name identical) ===');
  let groups = 0, rows = 0;
  for (const [, v] of map) {
    if (v.length > 1) {
      groups++; rows += v.length;
      v.forEach(i => console.log(`   id${i.id}  [${i.cat}] avail=${i.is_available}  "${i.name}"`));
      console.log('---');
    }
  }
  console.log(`groups=${groups} rows=${rows}`);

  console.log('\n=== legacy Liquor(cat 3) items with normalized twin in another cat ===');
  let withTwin = 0, noTwin = 0, twinAvail = 0;
  const twinList = [];
  for (const i of items.filter(x => x.category_id === 3)) {
    const others = (map.get(norm(i.name)) || []).filter(t => t.category_id !== 3);
    if (others.length) {
      withTwin++;
      if (others.some(o => o.is_available)) twinAvail++;
      twinList.push(`  id${i.id} avail=${i.is_available} "${i.name}" -> ${others.map(t => `[${t.cat}]id${t.id}${t.is_available ? 'A' : 'X'}`).join(', ')}`);
    } else noTwin++;
  }
  twinList.slice(0, 40).forEach(l => console.log(l));
  if (twinList.length > 40) console.log(`  ... +${twinList.length - 40} more`);
  console.log(`cat3 total=${items.filter(x => x.category_id === 3).length}  withTwin=${withTwin} (of which ${twinAvail} have an AVAILABLE twin)  noTwin=${noTwin}`);

  console.log('\n=== near-dupes: same normalized name MINUS size suffix (brand-only collision) ===');
  const stripSize = n => norm(n).replace(/(ml|peg|quarter|half|full|pint)$/i, '');
  const bmap = new Map();
  for (const i of items) { const k = stripSize(i.name); if (!bmap.has(k)) bmap.set(k, []); bmap.get(k).push(i); }
  let bg = 0;
  for (const [, v] of bmap) {
    const cats = new Set(v.map(x => x.cat));
    if (cats.size > 1 && v.length > 1) {
      bg++;
      if (bg <= 25) {
        console.log(`brand-cluster: ${v.map(i => `[${i.cat}]${i.is_available ? 'A' : 'X'}"${i.name}"`).join(' | ')}`);
      }
    }
  }
  console.log(`cross-cat brand clusters=${bg}`);
  db.close();
})();
