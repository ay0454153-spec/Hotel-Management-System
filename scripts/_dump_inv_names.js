const fs = require('fs');
const path = require('path');
const init = require('sql.js');
init().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')));
  const r = db.exec('SELECT id,name,bottle_size_ml,category FROM inventory_items ORDER BY name');
  r[0].values.forEach(v => console.log(`${v[0]}\t${v[1]}\t${v[2]}\t${v[3]}`));
});
