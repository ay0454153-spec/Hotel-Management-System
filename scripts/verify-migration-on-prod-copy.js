// Verify migration 26 (bill sequence fix) on a COPY of the real post-import
// production DB. Runs the exported migration chain (phase1=17, phase5=18,
// phase6=26) then checks bill_sequences + allocates the next bill number.
// Read-only against production — operates on a temp copy.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { MIGRATIONS: phase1 } = require('../database/phase1_foundation_migrations');
const { MIGRATIONS: phase5 } = require('../database/phase5_purchase_migrations');
const { MIGRATIONS: phase6 } = require('../database/phase6_billsequence_migrations');
const { BillService } = require('../services/commercial/BillService');

const SRC = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'samindra.db');
const TMP = path.join(os.tmpdir(), 'hbd-mig-verify.db');

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  fs.copyFileSync(SRC, TMP);
  const db = new SQL.Database(fs.readFileSync(TMP));
  const q = s => { try { const r = db.exec(s); return r.length ? r[0].values : []; } catch (e) { return 'ERR:' + e.message; } };

  console.log('pre-migration: bills=' + JSON.stringify(q('SELECT COUNT(*) FROM bills')) + ' bill_prefix=' + JSON.stringify(q("SELECT value FROM settings WHERE key='bill_prefix'")) + ' bill_sequences=' + JSON.stringify(q("SELECT name FROM sqlite_master WHERE name='bill_sequences'")));

  // Run the exported migration chain (17, 18, 26). Inline 19-25 don't affect bill_sequences.
  for (const m of [...phase1, ...phase5, ...phase6]) {
    try { m.up(db); console.log('ran migration ' + m.version); }
    catch (e) { console.log('migration ' + m.version + ' ERR: ' + e.message); }
  }

  console.log('post-migration bill_sequences:', JSON.stringify(q('SELECT prefix,next_number FROM bill_sequences')));
  console.log('bills still:', JSON.stringify(q('SELECT COUNT(*) FROM bills')), 'latest:', JSON.stringify(q('SELECT bill_number FROM bills ORDER BY id DESC LIMIT 1')));

  const svc = new BillService(db);
  try { console.log('NEXT BILL (would be):', svc.allocateNextBillNumber('BILL')); }
  catch (e) { console.log('allocate ERR: ' + e.message); }
  db.close();
})().catch(e => { console.error('ERR', e); process.exit(1); });
