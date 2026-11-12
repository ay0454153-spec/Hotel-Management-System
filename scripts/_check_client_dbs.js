const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  const clientsDir = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients');

  const files = [];
  for (const c of fs.readdirSync(clientsDir, { withFileTypes: true })) {
    if (!c.isDirectory()) continue;
    const db = path.join(clientsDir, c.name, 'samindra.db');
    if (fs.existsSync(db)) files.push({ label: c.name + '/samindra.db', full: db });
    const autoDir = path.join(clientsDir, c.name, 'backups', 'auto');
    if (fs.existsSync(autoDir)) {
      for (const b of fs.readdirSync(autoDir).filter(f => f.endsWith('.db')).sort()) {
        files.push({ label: c.name + '/auto/' + b, full: path.join(autoDir, b) });
      }
    }
  }

  for (const f of files) {
    let out;
    try {
      const db = new SQL.Database(fs.readFileSync(f.full));
      const one = q => { const x = db.exec(q); return x[0] && x[0].values[0] ? x[0].values[0][0] : 'n/a'; };
      out = {
        size: fs.statSync(f.full).size,
        mtime: fs.statSync(f.full).mtime.toISOString().slice(0, 16),
        name: one("SELECT value FROM settings WHERE key='restaurant_name'"),
        dist: one("SELECT value FROM settings WHERE key='excise_district'"),
        menu: one('SELECT COUNT(*) FROM menu_items'),
        bills: one('SELECT COUNT(*) FROM bills'),
        schema: one('SELECT MAX(version) FROM schema_version'),
      };
      db.close();
    } catch (e) { out = { error: e.message }; }
    console.log(f.label.padEnd(70), JSON.stringify(out));
  }
})().catch(e => { console.error(e.stack || e.message); process.exit(1); });
