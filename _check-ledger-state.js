// One-off diagnostic: read ledger/alt-ledger state from the live client DB.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const dbPath = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db');
console.log('DB:', dbPath);

initSqlJs({ locateFile: f => path.join('node_modules/sql.js/dist', f) }).then(SQL => {
  const db = new SQL.Database(fs.readFileSync(dbPath));
  const q = (sql) => {
    const r = db.exec(sql);
    return r[0] ? r[0].values : [];
  };
  console.log('SETTINGS:', JSON.stringify(q("SELECT key,value FROM settings WHERE key IN ('ledger_alt_visible','ledger_alt_prefix','hide_non_tp')")));
  console.log('SCHEMA_VERSION:', JSON.stringify(q('SELECT MAX(version) FROM schema_version')));
  const cols = q('PRAGMA table_info(tables)').map(r => r[1]);
  console.log('tables cols incl ledger:', cols.includes('ledger'));
  const colsO = q('PRAGMA table_info(orders)').map(r => r[1]);
  console.log('orders cols incl ledger:', colsO.includes('ledger'));
  const colsB = q('PRAGMA table_info(bills)').map(r => r[1]);
  console.log('bills cols incl ledger:', colsB.includes('ledger'));
  if (cols.includes('ledger')) {
    console.log('ALT TABLES:', JSON.stringify(q("SELECT table_number, floor_name, ledger, status FROM tables WHERE ledger=1")));
  }
  console.log('BILL SEQ:', JSON.stringify(q("SELECT prefix,next_number FROM bill_sequences")));
  db.close();
}).catch(e => { console.error('ERR', e.message); process.exit(1); });
