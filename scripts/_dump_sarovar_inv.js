const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const dbp = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(dbp));
  const rows = db.exec(`SELECT id, name, bottle_size_ml, store_stock, counter_stock, category FROM inventory_items WHERE is_liquor=1 ORDER BY name`);
  const lines = rows[0].values.map((v) => `${v[0]}\t${v[1]}\t${v[2]}\tstore=${v[3]}\tcounter=${v[4]}\t${v[5]}`);
  fs.writeFileSync(path.join(__dirname, '_sarovar_inv.txt'), lines.join('\n'));
  console.log('wrote', lines.length, 'rows to scripts/_sarovar_inv.txt');
  // also non-liquor items (cold drinks/water/glass appear in godown book)
  const nl = db.exec(`SELECT id, name, bottle_size_ml, store_stock, counter_stock, category FROM inventory_items WHERE is_liquor=0 ORDER BY name`);
  const nlLines = nl[0] ? nl[0].values.map((v) => `${v[0]}\t${v[1]}\t${v[2]}\tstore=${v[3]}\tcounter=${v[4]}\t${v[5]}`) : [];
  fs.writeFileSync(path.join(__dirname, '_sarovar_inv_nl.txt'), nlLines.join('\n'));
  console.log('non-liquor:', nlLines.length);
  db.close();
});
