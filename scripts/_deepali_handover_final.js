// Final handover check: schema version, category print flags, identity/activation state.
const init = require('sql.js');
const fs = require('fs');
const path = require('path');
init().then(S => {
  const db = new S.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')));
  const q = s => { const r = db.exec(s); return r.length ? r[0].values : []; };
  console.log('schema_version:', JSON.stringify(q('SELECT MAX(version) FROM schema_version')));
  console.log('cat cols:', q('PRAGMA table_info(categories)').map(r => r[1]).join(','));
  console.log('cats:', JSON.stringify(q('SELECT id,name,item_type,print_kot,print_bar FROM categories ORDER BY id')));
  console.log('activation/install keys:', JSON.stringify(q("SELECT key,value FROM settings WHERE key IN ('activation_key','install_date','hotel_name','hotel_address','hotel_phone','excise_district','first_run_done')")));
  console.log('users:', JSON.stringify(q("SELECT id,username,role,length(password) pw,length(pin_hash) pin FROM users")));
  console.log('integrity:', JSON.stringify(q('PRAGMA integrity_check')), 'fk:', q('PRAGMA foreign_key_check').length);
  console.log('menu:', JSON.stringify(q('SELECT COUNT(*) FROM menu_items')), 'inv:', JSON.stringify(q('SELECT COUNT(*) FROM inventory_items')));
  db.close();
}).catch(e => console.log('ERR', e.message));
