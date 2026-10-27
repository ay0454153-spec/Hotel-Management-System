// scripts/_inspect_tiers.js — probe menu_item_prices tiers + area CSV alignment
const fs = require('fs');
const path = require('path');
const init = require('sql.js');

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
const CSV = 'C:\\Users\\sachR\\Downloads\\Item_AreawisePrice_99722.csv';

init().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB));
  const g = (s) => { try { const r = db.exec(s); return r.length ? r[0].values : []; } catch (e) { return [['ERR', e.message]]; } };
  const show = (l, v) => console.log(l + ':', v.length ? v.map(r => r.join(' | ')).join('\n  ') : '(none)');

  show('tiers', g('SELECT tier, COUNT(*) FROM menu_item_prices GROUP BY tier'));
  show('tier-count-per-item', g('SELECT cnt, COUNT(*) FROM (SELECT menu_item_id, COUNT(*) cnt FROM menu_item_prices GROUP BY menu_item_id) GROUP BY cnt'));
  show('sample', g('SELECT m.name, p.tier, p.price, m.price FROM menu_item_prices p JOIN menu_items m ON m.id=p.menu_item_id WHERE m.name LIKE "%Royal Stag%" LIMIT 15'));
  show('items w/o tiers', g('SELECT COUNT(*) FROM menu_items m WHERE NOT EXISTS (SELECT 1 FROM menu_item_prices p WHERE p.menu_item_id=m.id)'));

  // CSV: parse and cross-check coverage of area prices vs base
  const lines = fs.readFileSync(CSV, 'utf8').split(/\r?\n/).filter(l => l.trim());
  const header = lines[0].split(',').map(h => h.trim());
  console.log('csv header:', JSON.stringify(header));
  const idx = {}; header.forEach((h, i) => idx[h] = i);
  let n = 0, acDiff = 0, hutDiff = 0, restDiff = 0, cntDiff = 0, parcelDiff = 0;
  const catSet = new Set();
  for (const line of lines.slice(1)) {
    // naive split — check whether fields contain commas
    const f = line.split(',');
    if (f.length < header.length) continue;
    n++;
    catSet.add(f[idx.CategoryName]);
    const base = parseFloat(f[idx.ItemBasePrice]) || 0;
    if (parseFloat(f[idx.AC]) !== base && f[idx.AC]) acDiff++;
    if (parseFloat(f[idx.HUT]) !== base && f[idx.HUT]) hutDiff++;
    if (parseFloat(f[idx.Restaurant]) !== base && f[idx.Restaurant]) restDiff++;
    if (parseFloat(f[idx.Counter]) !== base && f[idx.Counter]) cntDiff++;
    if (parseFloat(f[idx.Parcel]) !== base && f[idx.Parcel]) parcelDiff++;
  }
  console.log(`csv rows=${n} acDiff=${acDiff} hutDiff=${hutDiff} restDiff=${restDiff} counterDiff=${cntDiff} parcelDiff=${parcelDiff}`);
  console.log('categories:', [...catSet].join(', '));

  // do menu names match CSV ItemName?
  const names = new Set(g('SELECT name FROM menu_items').map(r => r[0].toLowerCase().trim()));
  let match = 0, miss = 0; const missSample = [];
  for (const line of lines.slice(1)) {
    const f = line.split(',');
    if (f.length < header.length) continue;
    const nm = f[idx.ItemName].trim().toLowerCase();
    if (names.has(nm)) match++; else { miss++; if (missSample.length < 15) missSample.push(f[idx.ItemName]); }
  }
  console.log(`csv->menu name match: ${match} matched, ${miss} missed`);
  if (missSample.length) console.log('miss sample:', missSample.join(' || '));
});
