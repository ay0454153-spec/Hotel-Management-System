// Compare the clobbered sarovar file (deepali image, 12:53) vs the real deepali file (11:38)
// to see if any NEWER deepali data got written to the wrong path.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const A = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');        // clobbered (deepali image)
const B = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db');  // real deepali
const O = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db.ORIG-RECOVERED-2026-11-13.bak'); // original sarovar

const md5 = (p) => crypto.createHash('md5').update(fs.readFileSync(p)).digest('hex');
console.log('hashes:');
console.log('  sarovar-live (clobbered):', md5(A), fs.statSync(A).size);
console.log('  deepali-live           :', md5(B), fs.statSync(B).size);
console.log('  sarovar-ORIG recovered :', md5(O), fs.statSync(O).size);

initSqlJs().then((SQL) => {
  const probe = (p, label) => {
    const db = new SQL.Database(fs.readFileSync(p));
    const q = (s) => { const r = db.exec(s); return r.length ? r[0].values : []; };
    console.log('\n' + label);
    try {
      console.log('  restaurant:', JSON.stringify(q("SELECT value FROM settings WHERE key='restaurant_name'")));
      console.log('  max stock_movement:', JSON.stringify(q('SELECT MAX(id), MAX(created_at) FROM stock_movements')));
      console.log('  max bill:', JSON.stringify(q('SELECT MAX(id), MAX(paid_at) FROM bills')));
      console.log('  max order:', JSON.stringify(q('SELECT MAX(id), MAX(created_at) FROM orders')));
      console.log('  schema_version:', JSON.stringify(q('SELECT MAX(version) FROM schema_version')));
    } catch (e) { console.log('  ERR', e.message); }
    db.close();
  };
  probe(A, '--- sarovar LIVE FILE (should be clobbered deepali image)');
  probe(B, '--- hotel-deepali LIVE FILE');
  probe(O, '--- sarovar ORIGINAL (recovered .bak)');
});
