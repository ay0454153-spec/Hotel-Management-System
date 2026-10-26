const fs = require('fs'), path = require('path'), initSqlJs = require('sql.js');
(async () => {
  const SQL = await initSqlJs();
  const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
  const db = new SQL.Database(fs.readFileSync(DB));
  db.run("UPDATE menu_items SET short_code=NULL WHERE short_code='.'");
  fs.writeFileSync(DB, Buffer.from(db.export()));
  const r = db.exec("SELECT COUNT(*) FROM menu_items WHERE short_code<>''");
  console.log('short_code now:', r[0].values[0][0]);
  const r2 = db.exec("SELECT name,short_code FROM menu_items WHERE short_code IS NOT NULL AND length(short_code)<2");
  console.log('sub-2-char codes left:', JSON.stringify(r2.length ? r2[0].values : []));
  db.close();
})();
