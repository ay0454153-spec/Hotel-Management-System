// Read-only: live sarovar DB schema stamp + cloud_approvals presence.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

(async () => {
  const SQL = await initSqlJs();
  const dbPath = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
  const db = new SQL.Database(fs.readFileSync(dbPath));
  const r = db.exec('SELECT MAX(version) FROM schema_version');
  console.log('LIVE-SAROVAR-STAMP:', r[0].values[0][0]);
  const r2 = db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='cloud_approvals'");
  console.log('cloud_approvals exists:', r2.length > 0);
  const r3 = db.exec('SELECT version, description FROM schema_version ORDER BY version DESC LIMIT 6');
  if (r3.length) for (const row of r3[0].values) console.log(row[0], '-', String(row[1]).slice(0, 80));
  db.close();
})();
