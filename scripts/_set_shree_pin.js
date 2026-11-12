const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { hashPin, verifyPin } = require('../electron/utils/pinCrypto');

const PIN = '1122';

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  const targets = [
    path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'sarovar', 'samindra.db'),
    path.join(__dirname, '..', 'resources', 'seed', 'samindra.db'),
  ];
  for (const p of targets) {
    if (!fs.existsSync(p)) { console.log('MISSING ' + p); continue; }
    const db = new SQL.Database(fs.readFileSync(p));
    const hash = hashPin(PIN);
    db.run('UPDATE users SET pin=? WHERE id=1', [hash]);
    // verify write + verifyPin round-trip
    const st = db.prepare('SELECT pin FROM users WHERE id=1');
    let stored = null;
    if (st.step()) stored = st.getAsObject().pin;
    st.free();
    fs.writeFileSync(p, Buffer.from(db.export()));
    db.close();
    console.log(path.basename(path.dirname(p)) + '/' + path.basename(p) + ' pin=' + (stored || '').slice(0, 7) + '... verifyPin=' + verifyPin(stored, PIN));
  }
})().catch(e => { console.error(e.stack || e.message); process.exit(1); });
