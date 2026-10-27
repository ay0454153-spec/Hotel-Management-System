// scripts/_sarovar_drop_seeds.js — hard-remove the 10 seeded T-0x tables plus
// the 3 dev-QA orders pinned to them. 'inactive' didn't stick: getAll derives
// occupied/billing from live orders and rewrites table status on save.
// Sarovar hasn't gone live — order ids 1..3 are machine QA noise.
const fs = require('fs');
const path = require('path');
const init = require('sql.js');

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');

init().then(SQL => {
  const bak = DB.replace(/\.db$/, `-pre-dropseeds-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.db`);
  fs.copyFileSync(DB, bak);
  console.log('backup:', bak);

  const db = new SQL.Database(fs.readFileSync(DB));
  db.exec('BEGIN');
  try {
    const ids = db.exec("SELECT id FROM tables WHERE table_number LIKE 'T-%'")[0].values.map(r => r[0]);
    const inList = ids.join(',');
    const oids = db.exec(`SELECT id FROM orders WHERE table_id IN (${inList})`);
    if (oids.length) {
      const oin = oids[0].values.map(r => r[0]).join(',');
      db.run(`DELETE FROM order_items WHERE order_id IN (${oin})`);
      db.run(`DELETE FROM orders WHERE id IN (${oin})`);
      console.log(`deleted ${oids[0].values.length} QA orders`);
    }
    db.run(`DELETE FROM tables WHERE id IN (${inList})`);
    db.exec('COMMIT');
    console.log(`deleted ${ids.length} seed tables`);
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  fs.writeFileSync(DB, Buffer.from(db.export()));
  const r = db.exec('SELECT floor_name, COUNT(*) c FROM tables GROUP BY floor_name ORDER BY floor_name');
  console.log('now:', r[0].values.map(v => `${v[0]}=${v[1]}`).join('  '), 'total', r[0].values.reduce((a, v) => a + v[1], 0));
});
