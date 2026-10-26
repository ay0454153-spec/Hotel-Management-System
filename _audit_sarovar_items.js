const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')));
  const all = (s, p = []) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };

  // actual categories schema first (column names vary)
  const catCols = all('PRAGMA table_info(categories)').map((c) => c[1]);
  console.log('categories cols:', JSON.stringify(catCols));
  const stationCol = catCols.find((c) => /station|kind|type|dept|area/i.test(c)) || null;
  console.log('station-like col:', stationCol);

  // menu_items by category
  console.log('=== menu_items per category ===');
  const cats = all(`SELECT c.id, c.name, ${stationCol ? 'c.' + stationCol : 'NULL'}, COUNT(m.id), SUM(m.is_liquor),
    SUM(CASE WHEN m.peg_size_ml > 0 THEN 1 ELSE 0 END)
    FROM categories c LEFT JOIN menu_items m ON m.category_id = c.id
    GROUP BY c.id ORDER BY c.id`);
  for (const c of cats) console.log(`  cat ${c[0]} ${c[1]} [${c[2]}]: ${c[3]} items, ${c[4] || 0} liquor, ${c[5] || 0} peg`);

  // sample names from ambiguous categories
  for (const cid of [10, 12, 13, 14, 6, 9]) {
    const items = all('SELECT name, peg_size_ml, price FROM menu_items WHERE category_id = ? ORDER BY name LIMIT 15', [cid]);
    console.log(`--- cat ${cid} samples:`, JSON.stringify(items));
  }

  // inventory_items classification
  console.log('=== inventory_items ===');
  console.log('by category:', JSON.stringify(all(`SELECT COALESCE(category,'(null)'), COUNT(*), SUM(is_liquor), SUM(counter_stock>0), SUM(store_stock>0) FROM inventory_items GROUP BY category ORDER BY 2 DESC`)));

  // does schema even have 'station' on categories or a kitchen/bar split elsewhere?
  console.log('categories cols:', JSON.stringify(all('PRAGMA table_info(categories)').map(c => c[1])));
  console.log('inventory cols sample:', JSON.stringify(all('PRAGMA table_info(inventory_items)').map(c => c[1])));

  // menu_items → inventory_items linkage coverage
  console.log('=== menu→inventory linkage ===');
  console.log('linked:', JSON.stringify(all('SELECT COUNT(*), SUM(inventory_item_id IS NOT NULL) FROM menu_items')));
  console.log('unlinked by cat:', JSON.stringify(all(`SELECT COALESCE(c.name,'(none)'), COUNT(*) FROM menu_items m LEFT JOIN categories c ON c.id=m.category_id WHERE m.inventory_item_id IS NULL GROUP BY c.name ORDER BY 2 DESC`)));

  // === ClosingStock sheet: parse and match items + extract LAST day block ===
  const dir = path.join(process.env.TEMP, 'counter_stock_xlsx', 'xl');
  const ssXml = fs.readFileSync(path.join(dir, 'sharedStrings.xml'), 'utf8');
  const ss = [...ssXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    (m[1].match(/<t[^>]*>([\s\S]*?)<\/t>/g) || []).map((t) => t.replace(/<[^>]+>/g, '')).join(''));
  function colToIdx(ref) { let n = 0; for (const c of ref) n = n * 26 + (c.charCodeAt(0) - 64); return n - 1; }
  const xml = fs.readFileSync(path.join(dir, 'worksheets', 'sheet1.xml'), 'utf8');
  const sheet = [];
  for (const rm of xml.matchAll(/<row r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells = [];
    for (const cm of rm[2].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const ref = (cm[1].match(/r="([A-Z]+)\d+/) || [])[1];
      const typ = (cm[1].match(/t="(\w+)"/) || [])[1];
      const val = (cm[2].match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      if (!ref) continue;
      const ci = colToIdx(ref);
      cells[ci] = typ === 's' ? ss[Number(val)] : val;
    }
    sheet[Number(rm[1])] = cells;
  }
  // find where day blocks repeat: row2 headers — locate 'Open-ing' / 'Closing' / 'Loose Weight' column sets
  const hdr = sheet[2] || [];
  const closingCols = [], looseWtCols = [], itemCols = [];
  hdr.forEach((v, i) => { const s = String(v || '').replace(/[\s-]+/g, ''); if (s === 'Closing') closingCols.push(i); if (/looseweight/i.test(s)) looseWtCols.push(i); });
  console.log('day blocks — Closing col idxs:', JSON.stringify(closingCols), 'LooseWeight idxs:', JSON.stringify(looseWtCols));

  // extract item rows: col D=Sr, E=Item Name; last day block's Closing + Loose Weight
  const items = [];
  for (let r = 3; r < sheet.length; r++) {
    const row = sheet[r]; if (!row) continue;
    const name = row[4]; if (!name) continue;
    const rec = { name: String(name).trim(), qtyPerBottleMl: row[5], dayClosings: {}, dayLooseWt: {} };
    closingCols.forEach((c, di) => { if (row[c] !== undefined && row[c] !== '') rec.dayClosings[di] = Number(row[c]); });
    looseWtCols.forEach((c, di) => { if (row[c] !== undefined && row[c] !== '') rec.dayLooseWt[di] = Number(row[c]); });
    items.push(rec);
  }
  console.log('closingStock rows parsed:', items.length);
  const lastDay = Math.max(...items.flatMap((i) => Object.keys(i.dayClosings).map(Number)));
  console.log('last populated day-block index:', lastDay);
  // match rate vs inventory_items names
  const invNames = new Map(all('SELECT id, name FROM inventory_items').map((r) => [String(r[1]).trim().toLowerCase(), r[0]]));
  let hit = 0, miss = 0; const missSamples = [];
  for (const it of items) {
    const k = it.name.toLowerCase();
    if (invNames.has(k)) hit++;
    else { miss++; if (missSamples.length < 12) missSamples.push(it.name); }
  }
  console.log(`name match vs inventory_items: ${hit} hit / ${miss} miss`);
  console.log('miss samples:', JSON.stringify(missSamples));
  db.close();
})();
