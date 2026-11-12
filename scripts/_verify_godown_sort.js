// Read-only verify: does the live store_sort reproduce the godown register order?
const fs = require('fs'), os = require('os'), path = require('path');
const initSqlJs = require('sql.js');
const x = require('xlsx');
const D = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'sarovar', 'samindra.db');
const wb = x.readFile('C:/Users/sachR/Downloads/Godawn Stock Nov 2026.xlsx');
const d = x.utils.sheet_to_json(wb.Sheets['ClosingStock'], { header: 1, defval: '' });
const xOrder = [];
for (let i = 2; i < d.length; i++) { const n = String(d[i][0]).trim(); if (n) xOrder.push(n.toLowerCase()) }

initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(D));
  const rows = db.exec(`SELECT name, store_sort FROM inventory_items
    WHERE is_liquor=1 ORDER BY (store_sort IS NULL OR store_sort=0), store_sort, name`)[0].values;
  console.log(`liquor rows: ${rows.length}, with store_sort: ${rows.filter(r => r[1] > 0).length}`);
  console.log('\nfirst 20 in godown order:');
  rows.slice(0, 20).forEach(r => console.log(`  ${String(r[1]).padStart(5)} ${r[0]}`));
  console.log('\nslotted extras (non-10 multiples + tail):');
  rows.filter(r => r[1] % 10 !== 0).forEach(r => console.log(`  ${String(r[1]).padStart(5)} ${r[0]}`));
  rows.filter(r => r[1] >= 3270).forEach(r => console.log(`  ${String(r[1]).padStart(5)} ${r[0]} (tail)`));
  // order agreement: strip xlsx-only name, compare sequences pairwise
  const appSeq = rows.map(r => r[0].toLowerCase());
  let agree = 0, tot = 0;
  for (let i = 0; i < xOrder.length; i++) for (let j = i + 1; j < xOrder.length; j++) {
    const a = appSeq.indexOf(xOrder[i]), b = appSeq.indexOf(xOrder[j]);
    if (a >= 0 && b >= 0) { tot++; if (a < b) agree++ }
  }
  console.log(`\npairwise order agreement: ${agree}/${tot} (${(100 * agree / tot).toFixed(2)}%)`);
  db.close();
}).catch(e => { console.error('ERR', e); process.exit(1) });
