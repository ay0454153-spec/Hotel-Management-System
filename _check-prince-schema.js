// One-off: verify prince DB schema version + customers.wholesale_markup.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

(async () => {
  const SQL = await initSqlJs();
  for (const key of ['prince', 'hotel-deepali']) {
    const dbPath = path.join(process.env.APPDATA, 'samindra', 'clients', key, 'samindra.db');
    if (!fs.existsSync(dbPath)) { console.log(key, ': NO DB'); continue; }
    const db = new SQL.Database(fs.readFileSync(dbPath));
    console.log('===', key, '===');
    try { console.log('user_version =', JSON.stringify(db.exec('PRAGMA user_version')[0].values)); } catch (e) { console.log('user_version ERR', e.message); }
    for (const tbl of ['schema_version', 'migrations', 'schema_migrations']) {
      try {
        const r = db.exec(`SELECT * FROM ${tbl}`);
        console.log(tbl, '=>', r.length ? JSON.stringify(r[0].values.slice(-5)) : 'empty');
      } catch (e) { console.log(tbl, ': absent'); }
    }
    const cols = [];
    const st = db.prepare('PRAGMA table_info(customers)');
    while (st.step()) cols.push(st.getAsObject().name);
    st.free();
    console.log('customers cols:', cols.join(','));
    console.log('has wholesale_markup:', cols.includes('wholesale_markup'));
    db.close();
  }
})().catch(e => { console.error('FATAL', e); process.exit(1); });
