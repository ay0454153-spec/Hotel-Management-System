const initSqlJs = require('sql.js');
const fs = require('fs');
(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync('C:/Users/sachR/Downloads/hotelbardost-backup-1794577716763 (1).db'));
  const q = (s, p) => { try { const r = []; const st = db.prepare(s); st.bind(p || []); while (st.step()) r.push(st.getAsObject()); st.free(); return r; } catch (e) { return 'ERR ' + e.message; } };
  console.log('PRINTER SETTINGS:');
  console.log(JSON.stringify(q("SELECT key,value FROM settings WHERE key LIKE '%print%' OR key LIKE '%thermal%' OR key LIKE '%kot%' OR key LIKE '%bar%' ORDER BY key"), null, 1));
  console.log('CATEGORY ROUTING (print_kot/print_bar flags):');
  console.log(JSON.stringify(q('SELECT id,name,print_kot,print_bar FROM categories ORDER BY id'), null, 1));
  console.log('PRINTER/STATION TABLES:');
  console.log(JSON.stringify(q("SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE '%print%' OR name LIKE '%station%' OR name LIKE '%device%')")));
  console.log('ALL settings keys containing device/printer-ish values:');
  console.log(JSON.stringify(q("SELECT key,value FROM settings WHERE value LIKE '%EPSON%' OR value LIKE '%POS%' OR value LIKE '%Xprinter%' OR value LIKE '%printer%' OR key LIKE '%device%' ORDER BY key"), null, 1));
  db.close();
})();
