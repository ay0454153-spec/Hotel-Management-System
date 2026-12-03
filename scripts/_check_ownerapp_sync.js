// Read-only check: does live sarovar DB have cloud_approvals + what is MAX(schema_version)?
const fs = require('fs');
const path = require('path');
const os = require('os');
const initSqlJs = require('sql.js');

(async () => {
  const SQL = await initSqlJs();
  const dbPath = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'sarovar', 'samindra.db');
  if (!fs.existsSync(dbPath)) { console.log('NO LIVE DB at', dbPath); return; }
  const db = new SQL.Database(fs.readFileSync(dbPath));
  const v = db.exec('SELECT MAX(version) FROM schema_version');
  console.log('MAX schema_version:', v[0] ? v[0].values[0][0] : 'none');
  const t = db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='cloud_approvals'");
  console.log('cloud_approvals table:', t.length && t[0].values.length ? 'EXISTS' : 'MISSING');
  // pairing status hint
  try {
    const s = db.exec("SELECT key, value FROM settings WHERE key IN ('cloud_installation_id','cloud_paired','restaurant_name')");
    console.log('cloud settings:', s.length ? JSON.stringify(s[0].values) : 'none');
  } catch (e) { console.log('settings read err', e.message); }
})();
