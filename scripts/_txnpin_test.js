const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const { getTxnPinHash, requireTxnPin, findOwnerByPin, hashPin, pinMatches } = require('../electron/utils/pinGuard');

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra/clients/hotel-deepali/samindra.db')));

  // 1. Current state — txn pin unset → owner-pin fallback expected
  console.log('txn_pin_hash configured?', !!getTxnPinHash(db));
  const ownerPins = db.exec("SELECT name, substr(pin,1,7) pf FROM users WHERE role='owner' AND is_active=1");
  console.log('owner pin formats:', JSON.stringify(ownerPins[0]?.values || []));

  // 2. Fallback path — owner pin still opens gates when txn pin unset
  //    (probe common test pins against the real owner hash)
  for (const cand of ['1234', '0000', '1111']) {
    const g = requireTxnPin(db, cand, 'probe_fallback');
    if (g.ok) { console.log(`fallback: pin ${cand} accepted via owner pin (owner=${g.owner.name})`); break; }
  }

  // 3. Simulate setTxnPin — insert txn_pin_hash (IN MEMORY, never saved)
  db.prepare("INSERT OR REPLACE INTO settings (key,value,updated_at) VALUES ('txn_pin_hash',?,datetime('now','localtime'))").run([hashPin('7777')]);
  console.log('txn_pin_hash now configured?', !!getTxnPinHash(db));

  // 4. TXN mode — '7777' must pass, anything else (incl. owner pins) must fail
  let g = requireTxnPin(db, '7777', 'bill_void');
  console.log('txn pin accepted?', g.ok, '| actor:', JSON.stringify(g.owner));
  g = requireTxnPin(db, '9999', 'bill_void');
  console.log('wrong pin rejected?', !g.ok, '|', g.error);
  g = requireTxnPin(db, '1234', 'bill_void');  // owner-style pin must now FAIL
  console.log('owner pin rejected in txn mode?', !g.ok, '|', g.error);
  g = requireTxnPin(db, '', 'bill_void');
  console.log('empty pin rejected?', !g.ok, '|', g.error);

  // 5. setTxnPin rule — pin equal to an owner login pin must be detectable
  console.log('collision check (findOwnerByPin 7777):', JSON.stringify(findOwnerByPin(db, '7777')));
})();
