// Lineage-gap fix: the installed build is the Sukhsagar binary; it expects
// tables that exist in sukhsagar's DB but never existed in the nashik-lineage
// v104 seed krishiraj was built from (e.g. guest_orders). Diff table sets and
// CREATE the missing ones (empty — fresh client, no data to copy).
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const APPLY = process.argv.includes('--apply');
const A = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-sukhsagar', 'samindra.db'); // donor schema
const B = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-krishiraj', 'hotel-krishiraj.db');  // target
(async () => {
  const SQL = await initSqlJs({ locateFile: f => require.resolve(`sql.js/dist/${f}`) });
  const da = new SQL.Database(fs.readFileSync(A));
  const dbb = new SQL.Database(fs.readFileSync(B));
  const tbls = (db) => { const st = db.prepare("SELECT name, sql FROM sqlite_master WHERE type='table'"); const m = new Map(); while (st.step()) { const r = st.getAsObject(); m.set(r.name, r.sql); } st.free(); return m; };
  const ta = tbls(da), tb = tbls(dbb);
  const missing = [...ta.keys()].filter(n => !tb.has(n));
  const extra = [...tb.keys()].filter(n => !ta.has(n));
  console.log('tables in sukhsagar missing from krishiraj:', JSON.stringify(missing));
  console.log('tables in krishiraj not in sukhsagar:', JSON.stringify(extra));
  if (APPLY && missing.length) {
    fs.copyFileSync(B, `${B}.pre-gapfix-${Date.now()}`);
    for (const n of missing) { try { dbb.run(ta.get(n)); console.log('created', n); } catch (e) { console.log(`FAILED ${n}: ${e.message}`); } }
    fs.writeFileSync(B, Buffer.from(dbb.export()));
  }
  da.close(); dbb.close();
})().catch(e => { console.error(e); process.exit(1); });
