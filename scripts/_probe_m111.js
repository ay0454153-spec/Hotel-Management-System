// Probe: did migration 111 (purchases.round_off) apply to the live sarovar DB?
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

(async () => {
  const SQL = await initSqlJs();
  const dbPath = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
  const db = new SQL.Database(fs.readFileSync(dbPath));
  const v = db.exec('SELECT MAX(version) v FROM schema_version')[0].values[0][0];
  const cols = db.exec("SELECT name FROM pragma_table_info('purchases') WHERE name='round_off'");
  const hasRo = cols.length && cols[0].values.length ? cols[0].values[0][0] : 'MISSING';
  const migs = db.exec('SELECT version, description FROM schema_version WHERE version >= 109 ORDER BY version');
  console.log('schema_version:', v);
  console.log('round_off col:', hasRo);
  console.log('migrations >=109:', JSON.stringify(migs.length ? migs[0].values : []));
  db.close();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
