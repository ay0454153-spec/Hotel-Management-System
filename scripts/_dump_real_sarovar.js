const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const dbp = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(dbp));
  const st = fs.statSync(dbp);
  console.log('file:', dbp, st.size, 'mtime:', st.mtime);
  const rows = db.exec(`SELECT id, name, bottle_size_ml, store_stock, counter_stock, category, is_liquor
    FROM inventory_items ORDER BY is_liquor DESC, name`);
  const lines = rows[0].values.map((v) => `${v[0]}\t${v[1]}\t${v[2]}\tstore=${v[3]}\tcounter=${v[4]}\t${v[5]}\tlq=${v[6]}`);
  fs.writeFileSync(path.join(__dirname, '_sarovar_inv_real.txt'), lines.join('\n'));
  console.log('wrote', lines.length, 'rows');
  const liq = rows[0].values.filter((v) => v[6] === 1);
  console.log('liquor:', liq.length);
  db.close();
});
