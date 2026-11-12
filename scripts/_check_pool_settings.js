// Check hide_non_tp + pool settings on the live sarovar DB.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const dbPath = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(dbPath));
  const r = db.exec("SELECT key, value FROM settings WHERE key LIKE '%pool%' OR key LIKE '%non_tp%' OR key LIKE '%ntp%'");
  const vals = r[0] ? r[0].values : [];
  for (const [k, v] of vals) console.log(`${k} = ${JSON.stringify(v)}`);
  db.close();
});
