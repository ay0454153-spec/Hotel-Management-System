// Dump ALL settings + users-table shape from the shipped seed.
const fs = require('fs'), path = require('path');
require('sql.js')().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(path.join(__dirname, '..', 'resources', 'seed', 'samindra.db')));
  const r = db.exec('SELECT key, value FROM settings ORDER BY key');
  console.log('== ALL SETTINGS ==');
  if (r[0]) r[0].values.forEach(([k, v]) => console.log(` ${k} = ${String(v).slice(0, 70)}`));
  console.log('\n== users columns ==');
  const u = db.exec("PRAGMA table_info(users)")[0];
  console.log(u ? u.values.map(r => r[1]).join(',') : 'NO users table');
  console.log('user rows:', db.exec('SELECT COUNT(*) FROM users')[0].values[0][0]);
  // floor names + table layout identity
  console.log('\n== floors ==');
  const fl = db.exec('SELECT floor_name, COUNT(*) c FROM tables GROUP BY floor_name')[0];
  if (fl) fl.values.forEach(([f, c]) => console.log(` ${f}: ${c} tables`));
  db.close();
});
