// scripts/_fix_pin_sarovar.js — revert sarovar DB PIN to plaintext 1122
// so the stale installed build (plaintext compare, no pinCrypto) can log in.
// Backs up the DB first; writes via sql.js export.
const fs = require('fs');
const path = require('path');
const { getSql, one } = require('../tests/db-helpers');

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');

(async () => {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const bak = DB.replace(/\.db$/, `-pre-pin-revert-${stamp}.db`);
  fs.copyFileSync(DB, bak);
  console.log('backup:', bak);

  const SQL = await getSql();
  const db = new SQL.Database(fs.readFileSync(DB));
  db.run(`UPDATE users SET pin = '1122' WHERE id = 1`);
  const u = one(db, `SELECT id, name, pin FROM users WHERE id = 1`);
  console.log(`after: #${u.id} ${u.name} pin=${JSON.stringify(u.pin)}`);
  fs.writeFileSync(DB, Buffer.from(db.export()));
  db.close();
  console.log('written');
})().catch(e => { console.log('ERR ' + e.message); process.exit(1); });
