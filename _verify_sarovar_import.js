const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

// Parse the CSV (quoted fields, commas inside names).
function parseCsv(file) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim());
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = [];
    let cur = '', inQ = false;
    for (const ch of lines[i]) {
      if (ch === '"') inQ = !inQ;
      else if (ch === ',' && !inQ) { cells.push(cur); cur = ''; }
      else cur += ch;
    }
    cells.push(cur);
    rows.push({
      id: cells[0], cat: cells[1], name: cells[2],
      base: cells[10], ac: cells[13], counter: cells[16], hut: cells[19], parcel: cells[22],
    });
  }
  return rows;
}

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')));
  const all = (s, p = []) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };
  const one = (s, p = []) => { const v = all(s, p); return v.length ? v[0] : null; };

  // What price areas / tiers does this schema carry?
  console.log('menu_item_prices cols:', all('PRAGMA table_info(menu_item_prices)').map((c) => c[1]).join(', '));
  console.log('menu_items cols:', all('PRAGMA table_info(menu_items)').map((c) => c[1]).join(', '));
  console.log('price tiers:', JSON.stringify(all('SELECT DISTINCT tier, COUNT(*) FROM menu_item_prices GROUP BY tier')));

  const csv = parseCsv('C:/Users/sachR/Downloads/Item_AreawisePrice_99722.csv');
  let matched = 0, missing = 0, priceMismatch = 0;
  const samples = [];
  for (const r of csv) {
    const m = one('SELECT id, name, price FROM menu_items WHERE name = ? OR id = ?', [r.name, Number(r.id) || -1]);
    if (!m) { missing++; if (samples.length < 5) samples.push('MISSING: ' + r.name); continue; }
    matched++;
    const prices = all('SELECT tier, price FROM menu_item_prices WHERE menu_item_id = ?', [m[0]]);
    if (prices.length && Number(r.base) && !prices.some((p) => Number(p[1]) === Number(r.base))) {
      priceMismatch++;
      if (samples.length < 5) samples.push(`PRICE DIFF: ${r.name} csv-base=${r.base} db=${JSON.stringify(prices)}`);
    }
  }
  console.log(`CSV ${csv.length} rows -> matched ${matched}, missing ${missing}, base-price-mismatch ${priceMismatch}`);
  for (const s of samples) console.log(' ', s);

  // Recipe spot-check vs xlsx: just report recipe rows.
  console.log('recipe tables:', JSON.stringify(all("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%recipe%'")));
  for (const t of ['recipes', 'recipe_items', 'item_recipes']) {
    const n = one(`SELECT COUNT(*) FROM ${t}`);
    if (n) console.log(t, n[0], '| sample:', JSON.stringify(all(`SELECT * FROM ${t} LIMIT 3`)));
  }
  db.close();
})();
