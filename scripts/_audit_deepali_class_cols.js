// Check whether Deepali DB stores excise class per SKU (schema + values).
const init = require('sql.js');
const fs = require('fs');
const path = require('path');
init().then(S => {
  const db = new S.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')));
  const q = s => { const r = db.exec(s); return r.length ? r[0].values : []; };
  console.log('inventory_items cols:', q('PRAGMA table_info(inventory_items)').map(r => r[1]).join(','));
  const scm = q("SELECT name FROM sqlite_master WHERE type='table' AND name='scm_code_map'");
  if (scm.length) {
    console.log('scm_code_map cols:', q('PRAGMA table_info(scm_code_map)').map(r => r[1]).join(','));
    console.log('scm sample:', JSON.stringify(q('SELECT * FROM scm_code_map LIMIT 3')));
  }
  const t = q("SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE '%excise%' OR name LIKE '%class%' OR name LIKE '%scm%')").map(r => r[0]);
  console.log('excise/class/scm tables:', t.join(','));
  for (const n of t) {
    const cols = q(`PRAGMA table_info(${n})`).map(r => r[1]);
    console.log(` ${n}:`, cols.join(','), '| rows:', q(`SELECT COUNT(*) FROM ${n}`)[0]);
    for (const c of cols) if (/class|categor|type/i.test(c)) console.log(`   <<${c}>>:`, JSON.stringify(q(`SELECT ${c}, COUNT(*) FROM ${n} GROUP BY ${c} LIMIT 20`)));
  }
  db.close();
}).catch(e => { console.log('ERR', e.message); });
