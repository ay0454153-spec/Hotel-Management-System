// Check persisted floor_order/table_order vs actual table floor names.
const init = require('sql.js');
const fs = require('fs');
const path = require('path');
const client = process.argv[2] || 'sarovar';
const dbPath = path.join(process.env.APPDATA, 'samindra', 'clients', client, 'samindra.db');
init().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(dbPath));
  const q = (s, p = []) => { const st = db.prepare(s); st.bind(p); const r = []; while (st.step()) r.push(st.getAsObject()); st.free(); return r; };
  console.log('DB:', client);
  for (const r of q("SELECT key, value, updated_at FROM settings WHERE key IN ('floor_order','table_order')")) {
    console.log(`${r.key} = ${r.value}  (updated ${r.updated_at})`);
  }
  console.log('-- distinct floor_name in tables --');
  q('SELECT floor_name, COUNT(*) n FROM tables GROUP BY floor_name ORDER BY floor_name')
    .forEach(r => console.log(`  ${JSON.stringify(r.floor_name)} (${r.n} tables)`));
});
