const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const { verifyPin } = require('../electron/utils/pinCrypto');

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  const db = new SQL.Database(fs.readFileSync(path.join(__dirname, '..', 'dist-electron', 'win-unpacked', 'resources', 'seed', 'samindra.db')));
  const one = q => { const s = db.prepare(q); let v = null; if (s.step()) v = s.getAsObject(); s.free(); return v; };
  const u = one('SELECT pin FROM users WHERE id=1');
  const d = one("SELECT value FROM settings WHERE key='excise_district'");
  const n = one("SELECT value FROM settings WHERE key='restaurant_name'");
  const m = one('SELECT COUNT(*) c FROM menu_items');
  console.log('packed seed: name=' + n.value + ' dist=' + d.value + ' menu=' + m.c + ' pin1122=' + verifyPin(u.pin, '1122'));
  db.close();
})().catch(e => { console.error(e.stack || e.message); process.exit(1); });
