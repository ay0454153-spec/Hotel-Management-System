// scripts/_match_deepali_csv.js — map physical-count CSV rows → inventory_items.
// READ-ONLY. Output: scripts/_match_deepali_csv_out.json + console table.
const fs = require('fs');
const path = require('path');
const init = require('sql.js');

const DB_PATH = 'C:\\Users\\sachR\\Downloads\\hotelbardost-backup-1794905287062.db';
const CSV_PATH = 'C:\\Users\\sachR\\Downloads\\HotelBarDost_Bar-Stock-2026-11-16.csv';
const OUT = path.join(__dirname, '_match_deepali_csv_out.json');

const mlOf = (s) => { const m = String(s || '').toLowerCase().match(/(\d{2,4})\s*ml/); return m ? +m[1] : null; };

// normalize a name → stem tokens (size/packaging/descriptor noise removed)
const stem = (s) => String(s || '')
  .toLowerCase()
  .replace(/[`'´]/g, "'")
  .replace(/([a-z])(\d)/g, '$1 $2')               // pride180ml → pride 180ml
  .replace(/(\d)([a-z])/g, '$1 $2')               // 180ml → 180 ml
  .replace(/[^a-z0-9 ]/g, ' ')
  .replace(/\s+/g, ' ').trim()
  .split(' ')
  .filter(t => t &&
    !/^\d+$/.test(t) &&                            // drop pure size digits
    !['ml', 'pet', 'glass', 'btl', 'bottle', 'bottal', 'can', 'cans', 'os', 'w', 's', 'pk', 'pint', 'cl', 'ltr', 'l', 'x'].includes(t) &&
    !['whisky', 'whiskey', 'vodka', 'rum', 'gin', 'brandy', 'beer', 'wine', 'scotch', 'premium', 'blended', 'flavoured', 'flavor', 'flavour', 'original', 'deluxe', 'ultra', 'finest', 'classic', 'special', 'reserve', 'collection', 'extra', 'super', 'strong', 'mild', 'lager', 'port', 'fortified', 'the', 'of', 'and', 'a', 'no', 'party', 'edition', 'tease', 'jazzy', 'spicy', 'mint', 'minty', 'chilli', 'chili', 'smooth', 'valley', 'nashik', 'triple', 'distilled', 'straight', 'bourbon', 'kentucky', 'scottish', 'gold', 'label', 'barrel', 'select', 'aged', 'rare', 'dark', 'white', 'red', 'blue', 'black', 'green', 'silver', 'crown', 'royal', 'supreme', 'signature', 'grand', 'master', 'masters', 'm2', 'seagram', 'seagrams', 'sula', 'vin', 'karan', 'karans', 'radico', 'nv', 'goa', 'duet', 'lime', 'vivid', 'remix', 'alphonso', 'verve', 'cranberry', 'peppy', 'apple', 'french', 'pure', 'grain', 'prestige', 'no1', '1', '2', '12', 'eston', 'tuktuk', 'tuk'].includes(t)
  ).join(' ');

// keep a richer stem for tie-breaking (don't strip descriptor words)
const stem2 = (s) => String(s || '')
  .toLowerCase().replace(/[`'´]/g, "'")
  .replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2')
  .replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
  .split(' ')
  .filter(t => t && !/^\d+$/.test(t) && !['ml', 'pet', 'glass', 'btl', 'bottle', 'can', 'os', 'w', 'pk', 'pint', 'cl', 'ltr'].includes(t))
  .join(' ');

init().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB_PATH));
  const g = (s) => { const r = db.exec(s); return r.length ? r[0].values : []; };

  const inv = g(`SELECT id,name,bottle_size_ml,category,excise_class,origin,mrp,scm_item_code
    FROM inventory_items WHERE is_liquor=1`)
    .map(r => ({ id: r[0], name: r[1], size: r[2], cat: r[3], cls: r[4], origin: r[5], mrp: r[6], scm: r[7] }));

  // sealed menu rows: peg NULL or peg == bottle size (sells whole bottle)
  const sealed = g(`SELECT mi.id, mi.name, mi.peg_size_ml, mi.inventory_item_id, i.bottle_size_ml
    FROM menu_items mi JOIN inventory_items i ON i.id = mi.inventory_item_id
    WHERE i.is_liquor = 1 AND (mi.peg_size_ml IS NULL OR mi.peg_size_ml = i.bottle_size_ml)`)
    .map(r => ({ mid: r[0], name: r[1], peg: r[2], invId: r[3], bsize: r[4] }));

  // indexes
  const invById = new Map(inv.map(i => [i.id, i]));
  const sealedKey = new Map();  // stem|size -> [sealed rows]
  sealed.forEach(m => {
    const k = stem(m.name) + '|' + (m.bsize || '?');
    if (!sealedKey.has(k)) sealedKey.set(k, []);
    sealedKey.get(k).push(m);
  });
  const invKey = new Map();
  inv.forEach(i => {
    const k = stem(i.name) + '|' + (i.size || '?');
    if (!invKey.has(k)) invKey.set(k, []);
    invKey.get(k).push(i);
  });
  // fuzzy: stem2 -> inv ids (for unresolvable shorthand)
  const invStem2 = new Map();
  inv.forEach(i => {
    const k = stem2(i.name);
    if (!invStem2.has(k)) invStem2.set(k, []);
    invStem2.get(k).push(i);
  });
  const sealedStem2 = new Map();
  sealed.forEach(m => {
    const k = stem2(m.name) + '|' + (m.bsize || '?');
    if (!sealedStem2.has(k)) sealedStem2.set(k, []);
    sealedStem2.get(k).push(m);
  });

  // parse CSV
  const lines = fs.readFileSync(CSV_PATH, 'utf8').split(/\r?\n/).filter(l => l.trim());
  const rows = lines.slice(1).map(ln => {
    const c = ln.split(',');
    const num = v => { const n = parseFloat(String(v || '').trim()); return isNaN(n) ? 0 : n; };
    return {
      brand: c[0].trim(), category: (c[1] || '').trim(), size: (c[2] || '').trim(),
      sizeMl: mlOf(c[2]) || mlOf(c[0]),
      tpC: num(c[3]), tpG: num(c[4]), ntpC: num(c[5]), ntpG: num(c[6]), adj: num(c[7]),
    };
  }).filter(r => r.brand);

  const res = [];
  for (const r of rows) {
    const k = stem(r.brand) + '|' + (r.sizeMl || '?');
    const k2 = stem2(r.brand) + '|' + (r.sizeMl || '?');
    let hits = [];
    let how = '';
    // 1) sealed menu exact-stem+size
    hits = sealedKey.get(k) || []; how = 'sealed';
    // 2) inventory exact-stem+size
    if (!hits.length) { hits = invKey.get(k) || []; how = 'inv'; }
    // 3) looser stem2 (keeps flavour descriptors) on sealed then inv
    if (!hits.length) { hits = sealedStem2.get(k2) || []; how = 'sealed2'; }
    if (!hits.length) { hits = (invStem2.get(stem2(r.brand)) || []).filter(i => i.size === r.sizeMl); how = 'inv2'; }
    // resolve to inv ids
    const invIds = [...new Set(hits.map(h => h.invId || h.id))];
    const items = invIds.map(id => invById.get(id));
    res.push({ ...r, how, invIds, items: items.map(i => i ? `${i.id}:${i.name}` : null) });
  }

  const unmatched = res.filter(r => !r.invIds.length);
  const multi = res.filter(r => r.invIds.length > 1);
  // CSV dup rows (same stem+size twice)
  const seen = new Map();
  res.forEach((r, i) => { const k = stem(r.brand) + '|' + r.sizeMl; if (seen.has(k)) { r.dupOf = seen.get(k); } else seen.set(k, i); });
  const dups = res.filter(r => r.dupOf !== undefined);

  const out = { total: res.length, matched: res.filter(r => r.invIds.length).length, unmatched, multi, dups, rows: res };
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2));

  console.log(`rows=${res.length} matched=${out.matched} unmatched=${unmatched.length} multi=${multi.length} csvDups=${dups.length}`);
  console.log('\n--- ALL ROWS ---');
  res.forEach((r, i) => {
    const tgt = r.invIds.length ? r.items.join(' || ') : '*** NO MATCH ***';
    const nz = (r.tpC || r.tpG || r.ntpC || r.ntpG || r.adj) ? '*' : ' ';
    const dup = r.dupOf !== undefined ? ` [DUP of row ${r.dupOf}]` : '';
    console.log(`${String(i).padStart(3)}${nz} ${r.brand} [${r.category}/${r.size}] tpC=${r.tpC} tpG=${r.tpG} ntpC=${r.ntpC} ntpG=${r.ntpG} adj=${r.adj} => ${r.how}:${r.invIds.join(',') || '-'} ${tgt}${dup}`);
  });
  console.log('\nWrote', OUT);
});
