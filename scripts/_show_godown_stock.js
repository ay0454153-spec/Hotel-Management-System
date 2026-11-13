// Print current godown (store) + counter stock for sarovar, grouped by size.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const dbp = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(dbp));
  const rows = db.exec(`SELECT name, bottle_size_ml, store_stock, counter_stock, category
    FROM inventory_items WHERE store_stock != 0 OR counter_stock != 0
    ORDER BY bottle_size_ml DESC, name`)[0].values;
  const out = [];
  let cur = null, storeTot = 0, ctrTot = 0;
  for (const v of rows) {
    const size = v[1] ? `${v[1]}ml` : 'no-size';
    if (size !== cur) { cur = size; out.push(`\n=== ${size} ===`); }
    const s = Number(v[2]), c = Number(v[3]);
    storeTot += s; ctrTot += c;
    out.push(`  ${v[0].padEnd(42)} store=${String(s).padStart(5)}${c ? '  counter=' + c : ''}   [${v[4]}]`);
  }
  out.push(`\n-----------------------------------------------`);
  out.push(`TOTAL: store=${storeTot}  counter=${ctrTot}  items=${rows.length}`);
  const txt = out.join('\n');
  fs.writeFileSync(path.join(__dirname, '_godown_stock_now.txt'), txt);
  console.log(txt);
  db.close();
});
