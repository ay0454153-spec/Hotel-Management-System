// Inspect resources/seed/hotel-krishiraj.db — the template for new client DBs.
// Lists schema version, table list, row counts, key column shapes. Read-only.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const dbArg = process.argv.find(a => a.startsWith('--db='));
const P = dbArg ? dbArg.slice(5) : path.resolve('resources/seed/hotel-krishiraj.db');
(async () => {
  const SQL = await initSqlJs({ locateFile: f => require.resolve(`sql.js/dist/${f}`) });
  const db = new SQL.Database(fs.readFileSync(P));
  const q = (s, a = []) => { try { const st = db.prepare(s); st.bind(a); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o; } catch (e) { return null; } };
  console.log('DB:', P, `(${(fs.statSync(P).size / 1024).toFixed(0)} KB)`);
  console.log('schema_version:', JSON.stringify(q('SELECT * FROM schema_version LIMIT 1')));
  const tables = q("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").map(r => r.name);
  console.log('\ntables (' + tables.length + '):', tables.join(', '));
  const counts = {};
  for (const t of tables) { const c = q(`SELECT COUNT(*) c FROM "${t}"`); counts[t] = c ? c[0].c : 'ERR'; }
  console.log('\nrow counts:', JSON.stringify(counts, null, 1));
  for (const t of ['menu_items', 'inventory_items', 'categories', 'tables', 'users', 'settings']) {
    if (tables.includes(t)) {
      const cols = q(`PRAGMA table_info(${t})`).map(c => `${c.name}:${c.type}${c.notnull ? ' NN' : ''}${c.pk ? ' PK' : ''}`);
      console.log(`\n${t} cols:`, cols.join(', '));
    }
  }
  console.log('\nusers:', JSON.stringify(q('SELECT id,name,email,role FROM users')));
  console.log('\ncategories:', JSON.stringify(q('SELECT id,name,item_type FROM categories LIMIT 20')));
  console.log('\ntables sample:', JSON.stringify(q('SELECT * FROM tables LIMIT 5')));
  console.log('\nsettings identity:', JSON.stringify(q("SELECT key,value FROM settings WHERE key LIKE 'restaurant%' OR key LIKE 'excise%' OR key LIKE 'upi%' LIMIT 15")));
  console.log('\nmenu sample:', JSON.stringify(q('SELECT id,name,price,category_id,inventory_item_id,peg_size_ml FROM menu_items LIMIT 5')));
  db.close();
})().catch(e => { console.error(e); process.exit(1); });
