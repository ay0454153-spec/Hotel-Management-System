const fs = require('fs');
const { getSql } = require('./tests/db-helpers');
(async () => {
  const SQL = await getSql();
  for (const p of [
    process.env.APPDATA + '/samindra-dev/hotelbardost-app-c2a56036/clients/hotel-samindra/samindra.db',
    process.env.APPDATA + '/samindra/clients/hotel-samindra/samindra.db',
    'C:/Users/sachR/Downloads/samindra-backup-1793543911642.db',
  ]) {
    if (!fs.existsSync(p)) { console.log('missing:', p); continue; }
    const db = new SQL.Database(fs.readFileSync(p));
    const s = db.prepare('SELECT id,name,role,pin,password_hash FROM users');
    while (s.step()) { const o = s.getAsObject(); console.log(p.split('/').slice(-3).join('/'), '=>', JSON.stringify(o)); }
    s.free(); db.close();
  }
})();
