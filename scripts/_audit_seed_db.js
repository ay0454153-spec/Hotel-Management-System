// _audit_seed_db.js — pre-installer audit of resources/seed/samindra.db.
// Read-only. Reports: schema_version, seeded users, identity/license/cloud
// settings, data volumes per table, and which client's data is baked in.
const path = require('path'), fs = require('fs');
const initSqlJs = require('sql.js');

const q = (db, sql, params) => {
  try {
    const s = db.prepare(sql);
    if (params) s.bind(params);
    const rows = [];
    while (s.step()) rows.push(s.getAsObject());
    s.free();
    return rows;
  } catch (e) { return { err: e.message }; }
};
const n = (db, t) => {
  try { return db.exec(`SELECT COUNT(*) FROM "${t}"`)[0].values[0][0]; }
  catch { return 'NO TABLE'; }
};

initSqlJs().then(SQL => {
  const dbp = path.join(__dirname, '..', 'resources', 'seed', 'samindra.db');
  const size = fs.statSync(dbp).size;
  console.log('file:', dbp, `(${(size / 1024).toFixed(0)} KB)`);
  const db = new SQL.Database(fs.readFileSync(dbp));

  // integrity + version
  console.log('\n== INTEGRITY ==');
  console.log(q(db, 'PRAGMA integrity_check'));
  console.log('\n== SCHEMA VERSION ==');
  console.log('max:', q(db, 'SELECT MAX(version) v FROM schema_version'));
  console.log('last 5:', JSON.stringify(q(db, 'SELECT version,description FROM schema_version ORDER BY version DESC LIMIT 5')));

  // users — the headline check
  console.log('\n== USERS ==');
  const users = q(db, 'SELECT id, username, name, email, role, is_active, CASE WHEN pin IS NOT NULL AND pin<>\'\' THEN \'yes\' ELSE \'no\' END has_pin FROM users');
  console.log(users);
  console.log('user count:', n(db, 'users'));

  // settings of interest
  console.log('\n== IDENTITY / LICENSE / CLOUD SETTINGS ==');
  const keys = q(db, "SELECT key, value FROM settings WHERE key LIKE 'restaurant_%' OR key LIKE 'excise_%' OR key LIKE 'activation%' OR key LIKE 'cloud_%' OR key LIKE 'license%' OR key LIKE 'upi_%' OR key LIKE 'installation%' OR key LIKE 'setup%' OR key LIKE 'hide_%' ORDER BY key");
  for (const k of (Array.isArray(keys) ? keys : [])) console.log(` ${k.key} = ${k.value}`);

  // data volumes
  console.log('\n== TABLE ROW COUNTS ==');
  const tables = db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")[0].values.map(r => r[0]);
  for (const t of tables) {
    const c = n(db, t);
    if (c !== 0 && c !== 'NO TABLE') console.log(` ${t}: ${c}`);
  }

  // which client's data?
  console.log('\n== IDENTITY PROBE ==');
  console.log('sample tables:', JSON.stringify(q(db, 'SELECT table_number, floor_name FROM tables LIMIT 8')));
  console.log('sample menu:', JSON.stringify(q(db, 'SELECT name, price FROM menu_items LIMIT 5')));
  console.log('categories:', JSON.stringify(q(db, 'SELECT name FROM categories')));
  console.log('suppliers:', JSON.stringify(q(db, 'SELECT name FROM suppliers')));

  db.close();
});
