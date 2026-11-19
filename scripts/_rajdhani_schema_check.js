const fs = require('fs');
const initSqlJs = require('sql.js');
(async () => {
  const S = await initSqlJs();
  for (const [p, n] of [
    ['C:/Users/sachR/Downloads/HotelRajdhani_Ready_19Nov2026.db', 'ready'],
    ['C:/Users/sachR/Downloads/hotelbardost-backup-1795082410658.db', 'backup'],
    ['C:/Users/sachR/Downloads/hotel-rajdhani.db', 'orig-rajdhani'],
  ]) {
    if (!fs.existsSync(p)) { console.log(n, 'MISSING FILE'); continue; }
    const d = new S.Database(fs.readFileSync(p));
    const uv = d.exec('PRAGMA user_version');
    const keys = d.exec("SELECT key,value FROM settings WHERE key LIKE '%schema%' OR key LIKE '%version%' OR key LIKE '%migrat%'");
    const mt = d.exec("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%migrat%'");
    console.log(n, '| user_version=' + (uv.length ? uv[0].values[0][0] : '?'),
      '| settings-keys:', JSON.stringify(keys.length ? keys[0].values : []),
      '| migration-tables:', JSON.stringify(mt.length ? mt[0].values : []));
    d.close();
  }
})();
