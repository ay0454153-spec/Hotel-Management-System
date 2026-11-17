// READ-ONLY forensic audit of a downloaded client DB (Sarovar backup).
// NEVER writes back — sql.js works in-memory.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const DB_PATH = process.argv[2] || 'C:/Users/sachR/Downloads/hotelbardost-backup-1793925772998.db';

(async () => {
  const SQL = await initSqlJs({
    locateFile: f => path.join(__dirname, '../node_modules/sql.js/dist', f),
  });
  const buf = fs.readFileSync(DB_PATH);
  const db = new SQL.Database(buf);
  const all = (q, p = []) => db.exec(q, p).map(r => r.values.map(row => Object.fromEntries(r.columns.map((c, i) => [c, row[i]])))).flat();
  const one = (q, p = []) => (all(q, p)[0] || {});

  console.log('=== FILE ===');
  console.log('size:', fs.statSync(DB_PATH).size, 'bytes');

  console.log('\n=== SCHEMA VERSION ===');
  try { console.log(JSON.stringify(one('SELECT * FROM schema_version'), null, 0)); }
  catch (e) { console.log('no schema_version table:', e.message); }

  console.log('\n=== TABLES + ROW COUNTS ===');
  const tables = all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
  for (const t of tables) {
    try {
      const c = one(`SELECT COUNT(*) n FROM "${t.name}"`);
      console.log(String(c.n).padStart(7), t.name);
    } catch (e) { console.log('  ERR  ', t.name, e.message); }
  }

  console.log('\n=== SETTINGS (identity + client) ===');
  try {
    const s = all("SELECT key, value FROM settings WHERE key LIKE 'restaurant_%' OR key LIKE 'excise_%' OR key LIKE 'business%' OR key LIKE 'client%' OR key LIKE 'lan%' ORDER BY key");
    s.forEach(r => console.log(' ', r.key, '=', r.value));
  } catch (e) { console.log('settings err:', e.message); }

  db.close();
})();
