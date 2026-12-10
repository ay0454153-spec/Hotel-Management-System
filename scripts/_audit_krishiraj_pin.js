// Read-only: pin-related settings + user row on hotel-krishiraj DB.
// The owner-PIN gate (requireTxnPin) checks settings.txn_pin_hash FIRST —
// a leftover from the template seed would gate everything with the old pin.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const B = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-krishiraj', 'hotel-krishiraj.db');
(async () => {
  const SQL = await initSqlJs({ locateFile: f => require.resolve(`sql.js/dist/${f}`) });
  const db = new SQL.Database(fs.readFileSync(B));
  const q = (s, a = []) => { const st = db.prepare(s); st.bind(a); const r = []; while (st.step()) r.push(st.getAsObject()); st.free(); return r; };
  console.log('--- pin/txn/security settings ---');
  q("SELECT key, value FROM settings WHERE key LIKE '%pin%' OR key LIKE '%txn%' OR key LIKE '%lock%' OR key LIKE '%session%'").forEach(r => {
    console.log(`  ${r.key} = ${/hash|pin/i.test(r.key) && r.value.length > 20 ? r.value.slice(0, 12) + '...' : r.value}`);
  });
  console.log('--- users ---');
  q("SELECT id, name, email, role, substr(pin,1,10) pin10, substr(pin_hash,1,10) pinhash10, is_active FROM users").forEach(u => console.log(' ', JSON.stringify(u)));
  console.log('--- all settings keys containing old-client residue? ---');
  q("SELECT key, value FROM settings WHERE value LIKE '%deepali%' OR value LIKE '%Deepali%' OR value LIKE '%Tushar%' OR value LIKE '%93076%'").forEach(r => console.log('  RESIDUE:', r.key, '=', r.value));
  db.close();
})().catch(e => { console.error(e); process.exit(1); });
