// Audit the client's own backup file — identity, schema, contents (read-only).
const init = require('sql.js');
const fs = require('fs');
const F = 'C:\\Users\\sachR\\Downloads\\hotelbardost-backup-1794577716763.db';
console.log('exists:', fs.existsSync(F), '| size:', fs.existsSync(F) ? fs.statSync(F).size : '-', '| mtime:', fs.existsSync(F) ? fs.statSync(F).mtime.toISOString() : '-');
if (!fs.existsSync(F)) process.exit(0);
init().then(S => {
  const db = new S.Database(fs.readFileSync(F));
  const all = s => { try { const r = db.exec(s); return r.length ? r[0].values : []; } catch (e) { return 'ERR:' + e.message; } };
  console.log('schema_version:', JSON.stringify(all('SELECT MAX(version) FROM schema_version')));
  console.log('identity:', JSON.stringify(all("SELECT key,value FROM settings WHERE key IN ('restaurant_name','excise_district','activation_key','install_date','setup_complete')")));
  console.log('users:', JSON.stringify(all('SELECT id,name,role,is_active FROM users')));
  console.log('counts menu/inv/cats/bills:', JSON.stringify(all('SELECT (SELECT COUNT(*) FROM menu_items),(SELECT COUNT(*) FROM inventory_items),(SELECT COUNT(*) FROM categories),(SELECT COUNT(*) FROM bills)')));
  console.log('cats:', JSON.stringify(all('SELECT name FROM categories ORDER BY name')));
  console.log('cat cols:', all('PRAGMA table_info(categories)').map ? JSON.stringify(all('PRAGMA table_info(categories)').map(r => r[1])) : '?');
  console.log('integrity:', JSON.stringify(all('PRAGMA integrity_check')));
  db.close();
}).catch(e => console.log('ERR', e.message));
