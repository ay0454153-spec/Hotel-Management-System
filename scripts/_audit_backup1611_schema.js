const fs = require('fs');
const init = require('sql.js');
init().then(SQL => {
  const db = new SQL.Database(fs.readFileSync('C:/Users/sachR/Downloads/hotelbardost-backup_16-11.db'));
  for (const t of ['stock_movements','bills','inventory_items']) {
    console.log('=== ' + t);
    const s = db.prepare('PRAGMA table_info(' + t + ')');
    while (s.step()) { const r = s.getAsObject(); console.log(' ', r.name, r.type); }
    s.free();
  }
  const v = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name");
  const t = []; while (v.step()) t.push(v.getAsObject().name);
  console.log('TABLES:', t.join(','));
  // schema version table name?
  for (const cand of ['schema_version','schema_migrations','migrations']) {
    try {
      const s2 = db.prepare('SELECT * FROM ' + cand + ' ORDER BY 1 DESC LIMIT 3');
      console.log('=== ' + cand); let i = 0;
      while (s2.step() && i++ < 5) console.log(' ', JSON.stringify(s2.getAsObject()));
      s2.free();
    } catch (e) {}
  }
});
