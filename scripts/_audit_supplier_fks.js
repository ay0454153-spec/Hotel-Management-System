// Exhaustive scan: every column in the DB that references a supplier.
const init = require('sql.js');
const fs = require('fs');
const path = require('path');
const dbPath = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
init().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(dbPath));
  const q = (s, p = []) => { const st = db.prepare(s); st.bind(p); const r = []; while (st.step()) r.push(st.getAsObject()); st.free(); return r; };
  const tables = q("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").map(t => t.name);
  const hits = [];
  for (const t of tables) {
    const cols = db.exec(`PRAGMA table_info(${t})`)[0]?.values || [];
    for (const c of cols) {
      if (/supplier/i.test(c[1])) hits.push({ table: t, col: c[1] });
    }
  }
  console.log('=== every supplier-* column ===');
  hits.forEach(h => {
    const cnt = db.exec(`SELECT COUNT(*) FROM ${h.table} WHERE ${h.col} IS NOT NULL`)[0]?.values[0][0];
    console.log(`${h.table}.${h.col}  rows:${cnt}`);
  });
});
