// Check sarovar live DB printer + identity settings.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const dbPath = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(dbPath));
  const r = db.exec(
    "SELECT key, value FROM settings WHERE key LIKE '%printer%' OR key IN ('restaurant_name','thermal_paper_size')"
  );
  const vals = r[0] ? r[0].values : [];
  for (const [k, v] of vals) console.log(`${k} = ${JSON.stringify(v)}`);
  db.close();
});
