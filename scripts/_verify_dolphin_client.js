// Verify the hotel-dolphin client DB state: seeded owner row + client settings.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const DB = path.join(
  process.env.APPDATA,
  'samindra-dev', 'hotelbardost-app-c2a56036',
  'clients', 'hotel-dolphin', 'samindra.db'
);

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DB));

  const users = db.exec('SELECT id,name,email,role,is_active FROM users')[0];
  console.log('users:', JSON.stringify(users ? users.values : []));

  const settings = db.exec(
    "SELECT key,value FROM settings WHERE key IN ('restaurant_name','setup_complete','auto_seeded','menu_seeded','excise_district')"
  )[0];
  console.log('settings:', JSON.stringify(settings ? settings.values : []));

  const cats = db.exec('SELECT COUNT(*) AS c FROM categories')[0];
  const items = db.exec('SELECT COUNT(*) AS c FROM menu_items')[0];
  console.log('categories:', cats.values[0][0], 'menu_items:', items.values[0][0]);

  const schemaVer = db.exec('PRAGMA user_version')[0];
  console.log('schema_version:', schemaVer.values[0][0]);
})();
