const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const dir = path.join(process.env.APPDATA, 'samindra', 'backups', 'auto');
const files = fs.readdirSync(dir).filter(f => f.endsWith('.db')).sort().reverse().slice(0, 6);

initSqlJs({ locateFile: f => path.join('node_modules', 'sql.js', 'dist', f) }).then(SQL => {
  for (const f of files) {
    const fp = path.join(dir, f);
    try {
      const db = new SQL.Database(fs.readFileSync(fp));
      const r = db.exec("SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1 AND excise_class IS NOT NULL AND excise_class!=''");
      const scm = db.exec("SELECT COUNT(*) FROM inventory_items WHERE scm_item_code IS NOT NULL AND scm_item_code!=''");
      console.log(f, '| classified:', r[0] ? r[0].values[0][0] : '?', '| scm:', scm[0] ? scm[0].values[0][0] : '?');
      db.close();
    } catch (e) { console.log(f, '| ERR:', e.message); }
  }
});
