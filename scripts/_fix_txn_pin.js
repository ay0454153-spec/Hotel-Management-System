// Remove the leftover txn_pin_hash (old client's transaction PIN) from the
// hotel-krishiraj DB so privileged gates fall back to the owner login PIN.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const P = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-krishiraj', 'hotel-krishiraj.db');
(async () => {
  const SQL = await initSqlJs({ locateFile: f => require.resolve(`sql.js/dist/${f}`) });
  fs.copyFileSync(P, `${P}.pre-txnfix-${Date.now()}`);
  const db = new SQL.Database(fs.readFileSync(P));
  db.run("DELETE FROM settings WHERE key='txn_pin_hash'");
  fs.writeFileSync(P, Buffer.from(db.export()));
  const st = db.prepare("SELECT COUNT(*) c FROM settings WHERE key='txn_pin_hash'");
  st.step(); console.log('txn_pin_hash rows after:', st.getAsObject().c); st.free();
  db.close();
})().catch(e => { console.error(e); process.exit(1); });
