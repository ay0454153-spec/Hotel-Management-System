// One-off: stamp the hotel-dolphin client's owner email with the correct
// client domain. The DB was seeded from the bharat build (admin@hotelbharat.local).
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const DB = path.join(
  process.env.APPDATA,
  'samindra-dev', 'hotelbardost-app-c2a56036',
  'clients', 'hotel-dolphin', 'samindra.db'
);
const NEW_EMAIL = 'admin@hoteldolphin.local';

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DB));
  const before = db.exec("SELECT id,name,email,role FROM users WHERE role='owner'")[0];
  console.log('before:', JSON.stringify(before ? before.values : []));
  db.run('UPDATE users SET email=? WHERE id=1 AND role=?', [NEW_EMAIL, 'owner']);
  fs.writeFileSync(DB, Buffer.from(db.export()));
  const after = db.exec('SELECT id,name,email,role FROM users')[0];
  console.log('after:', JSON.stringify(after ? after.values : []));
})();
