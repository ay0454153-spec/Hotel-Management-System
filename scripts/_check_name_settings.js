const fs = require('fs');
const init = require('sql.js');
const P = 'C:/Users/sachR/Downloads/hotelbardost-backup_16-11-fixed.db';
init().then(S => {
  const db = new S.Database(fs.readFileSync(P));
  const s = db.prepare("SELECT key,value FROM settings WHERE key LIKE '%name%' OR key LIKE '%upi%' OR key LIKE '%client%' OR key LIKE '%hotel%' OR key LIKE '%restaurant%' OR key LIKE '%sarovar%' ORDER BY key");
  while (s.step()) { const r = s.getAsObject(); console.log(r.key, '=', String(r.value).slice(0, 80)); }
  s.free();
  // any 'sarovar' strings left anywhere in settings?
  const s2 = db.prepare("SELECT key,value FROM settings WHERE LOWER(value) LIKE '%sarovar%'");
  console.log('--- sarovar refs in settings:');
  let any = false;
  while (s2.step()) { any = true; const r = s2.getAsObject(); console.log(' ', r.key, '=', String(r.value).slice(0, 80)); }
  s2.free();
  if (!any) console.log('  none');
}).catch(e => { console.error(e); process.exit(1); });
