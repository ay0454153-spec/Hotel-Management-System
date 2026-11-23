// Build the installer seed from the live hotel-deepali client DB.
// Copies the file, sanitizes MACHINE-SPECIFIC rows on the copy only:
//   - settings.activation_key   (HMAC bound to this dev box's machineId)
//   - lan_devices rows          (stale dev-machine device registrations)
//   - cloud_uploads rows        (pending outbox jobs for a foreign installation)
// Everything else (users, menu, inventory, suppliers, tables, settings incl
// UPI) ships exactly as the client DB was delivered.
const init = require('sql.js');
const fs = require('fs');
const path = require('path');
const SRC = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db');
const OUT = path.join(__dirname, '..', 'resources', 'seed', 'samindra.db');

init({ locateFile: f => path.join(path.dirname(require.resolve('sql.js')), f) }).then(S => {
  const db = new S.Database(fs.readFileSync(SRC));
  const all = s => { const r = db.exec(s); return r.length ? r[0].values : []; };
  const one = s => { const r = all(s); return r.length ? r[0][0] : null; };

  db.run("UPDATE settings SET value='' WHERE key='activation_key'");
  db.run('DELETE FROM lan_devices');
  db.run('DELETE FROM cloud_uploads');
  db.run("DELETE FROM settings WHERE key LIKE 'cloud_%'");

  console.log('restaurant:', one("SELECT value FROM settings WHERE key='restaurant_name'"), '|', one("SELECT value FROM settings WHERE key='excise_district'"));
  console.log('menu/inv/users/bills/suppliers:', one('SELECT (SELECT COUNT(*) FROM menu_items)||"/"||(SELECT COUNT(*) FROM inventory_items)||"/"||(SELECT COUNT(*) FROM users)||"/"||(SELECT COUNT(*) FROM bills)||"/"||(SELECT COUNT(*) FROM suppliers)'));
  console.log('sensitive left:', JSON.stringify(all("SELECT key,value FROM settings WHERE key='activation_key' OR key LIKE 'cloud_%'")), '| lan_devices:', one('SELECT COUNT(*) FROM lan_devices'), '| cloud_uploads:', one('SELECT COUNT(*) FROM cloud_uploads'));
  console.log('integrity:', one('PRAGMA integrity_check'), '| fk:', all('PRAGMA foreign_key_check').length);
  console.log('schema v:', one('SELECT MAX(version) FROM schema_version'));

  fs.writeFileSync(OUT, Buffer.from(db.export()));
  db.close();
  console.log('WROTE', OUT, fs.statSync(OUT).size, 'bytes');
}).catch(e => { console.log('ERR', e.message); process.exit(1); });
