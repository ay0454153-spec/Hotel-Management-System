// Finish handover: verify integrity/users, copy DB + client.json to Downloads\Hotel_Deepali.
const init = require('sql.js');
const fs = require('fs');
const path = require('path');
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db');
const OUT_DIR = 'C:\\Users\\sachR\\Downloads\\Hotel_Deepali';
init().then(S => {
  const db = new S.Database(fs.readFileSync(DB));
  const all = s => { const r = db.exec(s); return r.length ? r[0].values : []; };
  console.log('users:', JSON.stringify(all('SELECT id,name,role,is_active,length(password_hash) pw,length(pin_hash) ph FROM users')));
  console.log('integrity:', JSON.stringify(all('PRAGMA integrity_check')), '| fk:', all('PRAGMA foreign_key_check').length);
  console.log('menu:', JSON.stringify(all('SELECT COUNT(*) FROM menu_items')), '| inv:', JSON.stringify(all('SELECT COUNT(*) FROM inventory_items')), '| archive:', JSON.stringify(all('SELECT COUNT(*) FROM excise_archive_items')), JSON.stringify(all('SELECT COUNT(*) FROM excise_archive_movements')));
  console.log('stock nonzero:', JSON.stringify(all('SELECT COUNT(*) FROM inventory_items WHERE current_stock<>0 OR store_stock<>0 OR counter_stock<>0')));
  console.log('schema v:', JSON.stringify(all('SELECT MAX(version) FROM schema_version')));
  db.close();
  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.copyFileSync(DB, path.join(OUT_DIR, 'samindra.db'));
  fs.writeFileSync(path.join(OUT_DIR, 'client.json'), '{ "active": "hotel-deepali" }\n');
  console.log('handover:', path.join(OUT_DIR, 'samindra.db'), fs.statSync(path.join(OUT_DIR, 'samindra.db')).size, 'bytes + client.json');
}).catch(e => console.log('ERR', e.message));
