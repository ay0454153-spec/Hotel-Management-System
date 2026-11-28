// Scan EVERY samindra.db on this machine for liquor/stock — find where entry landed
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const AD = process.env.APPDATA;

const found = [];
function scan(dir, depth) {
  if (depth > 6 || !fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!/node_modules|\.git/i.test(e.name)) scan(p, depth + 1); }
    else if (e.name === 'samindra.db' || /\.(db|bak)$/i.test(e.name) && /samindra/i.test(e.name)) found.push(p);
  }
}
scan(path.join(AD, 'samindra'), 0);
scan(path.join(AD, 'samindra-dev'), 0);

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, 'node_modules', 'sql.js', 'dist', f) });
  for (const p of found.sort()) {
    try {
      const db = new SQL.Database(fs.readFileSync(p));
      const q = s => { try { const r = db.exec(s); return r[0] ? r[0].values[0][0] : 0; } catch { return '-'; } };
      const inv = q('SELECT COUNT(*) FROM inventory_items');
      const stocked = q('SELECT COUNT(*) FROM inventory_items WHERE current_stock<>0 OR store_stock<>0 OR counter_stock<>0');
      const moves = q('SELECT COUNT(*) FROM stock_movements');
      if (Number(inv) > 0 || Number(stocked) > 0 || Number(moves) > 0) {
        const name = q("SELECT value FROM settings WHERE key='restaurant_name'");
        const liq = q('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1');
        const st = fs.statSync(p);
        console.log(`>>> ${name} | inv=${inv} liquor=${liq} STOCKED=${stocked} moves=${moves}`);
        console.log(`    ${p}  (${st.mtime.toISOString().slice(0, 16)})`);
      }
      db.close();
    } catch (e) { /* unreadable */ }
  }
  console.log('--- scan done, only DBs with inventory shown ---');
})();
