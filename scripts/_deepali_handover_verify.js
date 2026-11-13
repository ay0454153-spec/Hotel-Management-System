// Verify the HANDOVER file in Downloads (the one going to the client) — categories, flags, integrity, identity, hash match vs live.
const init = require('sql.js');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const LIVE = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db');
const OUT = 'C:\\Users\\sachR\\Downloads\\Hotel_Deepali\\samindra.db';
const OUTJ = 'C:\\Users\\sachR\\Downloads\\Hotel_Deepali\\client.json';
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
console.log('sha256 live   :', sha(LIVE));
console.log('sha256 sendout:', sha(OUT));
console.log('MATCH:', sha(LIVE) === sha(OUT));
console.log('client.json:', fs.readFileSync(OUTJ, 'utf8').trim());
init().then(S => {
  const db = new S.Database(fs.readFileSync(OUT));
  const all = s => { const r = db.exec(s); return r.length ? r[0].values : []; };
  console.log('schema v:', JSON.stringify(all('SELECT MAX(version) FROM schema_version')));
  console.log('categories:', JSON.stringify(all('SELECT name,item_type,print_kot,print_bar,(SELECT COUNT(*) FROM menu_items m WHERE m.category_id=c.id) FROM categories c ORDER BY item_type DESC,name')));
  console.log('any item outside 9 cats:', JSON.stringify(all('SELECT COUNT(*) FROM menu_items m WHERE m.category_id NOT IN (SELECT id FROM categories)')));
  console.log('uncategorised items:', JSON.stringify(all('SELECT COUNT(*) FROM menu_items WHERE category_id IS NULL')));
  console.log('integrity:', JSON.stringify(all('PRAGMA integrity_check')), '| fk:', all('PRAGMA foreign_key_check').length);
  console.log('identity:', JSON.stringify(all("SELECT key,value FROM settings WHERE key IN ('restaurant_name','excise_district','activation_key','install_date')")));
  console.log('owner:', JSON.stringify(all("SELECT name,role,is_active FROM users WHERE role='owner'")));
  console.log('stock nonzero:', JSON.stringify(all('SELECT COUNT(*) FROM inventory_items WHERE current_stock<>0 OR store_stock<>0 OR counter_stock<>0')), '| menu:', JSON.stringify(all('SELECT COUNT(*) FROM menu_items')), '| inv:', JSON.stringify(all('SELECT COUNT(*) FROM inventory_items')), '| archive:', JSON.stringify(all('SELECT COUNT(*) FROM excise_archive_items')), JSON.stringify(all('SELECT COUNT(*) FROM excise_archive_movements')));
  db.close();
}).catch(e => console.log('ERR', e.message));
