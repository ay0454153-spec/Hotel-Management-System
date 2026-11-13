// Blank 'aa' placeholder restaurant_address/phone in live Deepali DB,
// then refresh the handover copy and verify.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const DBP = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db');
const HANDOVER = 'C:/Users/sachR/Downloads/Hotel_Deepali/samindra.db';
initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(DBP));
  db.exec("UPDATE settings SET value='' WHERE key IN ('restaurant_address','restaurant_phone')");
  const q = (s) => { const r = db.exec(s); return r.length ? r[0].values : []; };
  console.log('restaurant_*:', JSON.stringify(q("SELECT key,value FROM settings WHERE key LIKE 'restaurant_%'")));
  console.log('integrity:', JSON.stringify(q('PRAGMA integrity_check')));
  console.log('fk violations:', q('PRAGMA foreign_key_check').length);
  fs.writeFileSync(DBP, Buffer.from(db.export()));
  db.close();
  fs.copyFileSync(DBP, HANDOVER);
  const a = fs.readFileSync(DBP), b = fs.readFileSync(HANDOVER);
  console.log('handover bytes:', b.length, 'identical:', Buffer.compare(a, b) === 0);
});
