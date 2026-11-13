// Deepali: check excise_archive contents + set excise_district=Nashik,
// refresh handover copy.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const DBP = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db');
const HANDOVER = 'C:/Users/sachR/Downloads/Hotel_Deepali/samindra.db';
initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(DBP));
  const q = (s) => { const r = db.exec(s); return r.length ? r[0].values : []; };
  const tables = q("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'excise%'").map(r => r[0]);
  for (const t of tables) {
    console.log(`${t}: ${q(`SELECT COUNT(*) FROM "${t}"`)[0][0]} rows`);
    const cols = q(`PRAGMA table_info("${t}")`).map(r => r[1]);
    const dateCol = cols.find(c => /date|time|at/i.test(c));
    if (dateCol) console.log(`   date range (${dateCol}):`, JSON.stringify(q(`SELECT MIN(${dateCol}), MAX(${dateCol}) FROM "${t}"`)));
    const sample = q(`SELECT * FROM "${t}" LIMIT 3`);
    if (sample.length) console.log('   sample:', JSON.stringify(sample[0]).slice(0, 250));
  }
  console.log('before:', JSON.stringify(q("SELECT value FROM settings WHERE key='excise_district'")));
  db.exec("UPDATE settings SET value='Nashik' WHERE key='excise_district'");
  console.log('after:', JSON.stringify(q("SELECT value FROM settings WHERE key='excise_district'")));
  console.log('integrity:', JSON.stringify(q('PRAGMA integrity_check')));
  fs.writeFileSync(DBP, Buffer.from(db.export()));
  db.close();
  fs.copyFileSync(DBP, HANDOVER);
  console.log('handover refreshed:', fs.statSync(HANDOVER).size, 'bytes');
});
