// Read-only: run the NEW inventory:getAll ORDER BY against live DB.
const fs = require('fs'), os = require('os'), path = require('path');
const initSqlJs = require('sql.js');
const D = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'sarovar', 'samindra.db');
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(D));
  const rows = db.exec(`SELECT name, store_sort, counter_sort FROM inventory_items ii
    WHERE ii.is_liquor=1
    ORDER BY (ii.store_sort IS NULL OR ii.store_sort = 0), ii.store_sort,
             (ii.counter_sort IS NULL OR ii.counter_sort = 0), ii.counter_sort, ii.name`)[0].values;
  console.log('first 15 (should be register 2L block):');
  rows.slice(0, 15).forEach(v => console.log(`  ss=${v[1]} cs=${v[2]}  ${v[0]}`));
  console.log('last 5:');
  rows.slice(-5).forEach(v => console.log(`  ss=${v[1]} cs=${v[2]}  ${v[0]}`));
  db.close();
}).catch(e => { console.error('ERR', e); process.exit(1) });
