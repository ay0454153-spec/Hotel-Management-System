// Final handover prep: fix category print flags (v104 routing), verify identity/users, refresh handover copy + client.json.
const init = require('sql.js');
const fs = require('fs');
const path = require('path');
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db');
const OUT_DIR = 'C:\\Users\\sachR\\Downloads\\Hotel_Deepali';
init().then(S => {
  const db = new S.Database(fs.readFileSync(DB));
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o; };
  const run = (s, p = []) => { const st = db.prepare(s); st.bind(p); st.step(); st.free(); };
  console.log('user cols:', all('PRAGMA table_info(users)').map(c => c.name).join(','));
  db.run('BEGIN');
  try {
    // v104 seeding rule: bar -> print_bar=1, kitchen -> print_kot=1 (mirror for new cats + ensure all)
    run("UPDATE categories SET print_bar=1, print_kot=0 WHERE item_type='bar'");
    run("UPDATE categories SET print_kot=1, print_bar=0 WHERE item_type='kitchen'");
    db.run('COMMIT');
  } catch (e) { db.run('ROLLBACK'); console.log('TX FAILED', e.message); process.exit(1); }
  fs.writeFileSync(DB, Buffer.from(db.export()));
  console.log('cats:', JSON.stringify(all('SELECT name,item_type,print_kot,print_bar FROM categories ORDER BY id')));
  console.log('settings:', JSON.stringify(all("SELECT key,value FROM settings WHERE key LIKE '%hotel%' OR key LIKE '%restaurant%' OR key LIKE '%first%' OR key LIKE '%district%' OR key LIKE '%activat%' OR key LIKE '%install%'")));
  console.log('users:', JSON.stringify(all('SELECT id,name,role,active FROM users')));
  console.log('integrity:', JSON.stringify(all('PRAGMA integrity_check')[0]), '| fk:', all('PRAGMA foreign_key_check').length);
  console.log('menu_items:', all('SELECT COUNT(*) n FROM menu_items')[0].n, '| inventory:', all('SELECT COUNT(*) n FROM inventory_items')[0].n, '| archive:', all('SELECT COUNT(*) n FROM excise_archive_items')[0].n, all('SELECT COUNT(*) n FROM excise_archive_movements')[0].n);
  console.log('schema v:', all('SELECT MAX(version) v FROM schema_version')[0].v);
  db.close();
  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.copyFileSync(DB, path.join(OUT_DIR, 'samindra.db'));
  fs.writeFileSync(path.join(OUT_DIR, 'client.json'), '{ "active": "hotel-deepali" }\n');
  console.log('handover refreshed:', path.join(OUT_DIR, 'samindra.db'), fs.statSync(path.join(OUT_DIR, 'samindra.db')).size, 'bytes + client.json');
}).catch(e => console.log('ERR', e.message));
