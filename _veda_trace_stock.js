// Trace liquor stock across all hotel-veda DB copies/backups + related client DBs
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const AD = process.env.APPDATA;
const cands = [];
// live + every backup under clients\hotel-veda
const vdir = path.join(AD, 'samindra', 'clients', 'hotel-veda');
for (const f of fs.readdirSync(vdir)) {
  const p = path.join(vdir, f);
  if (fs.statSync(p).isFile() && /\.(db|bak)$/i.test(f)) cands.push(p);
}
for (const f of fs.readdirSync(path.join(vdir, 'backups', 'auto'))) {
  cands.push(path.join(vdir, 'backups', 'auto', f));
}
// other client DBs that might be the stock source
for (const k of ['hotel-satara', 'hotel-veda']) {
  const p = path.join(AD, 'samindra', 'clients', k, 'samindra.db');
  if (fs.existsSync(p) && !cands.includes(p)) cands.push(p);
}
// samindra-dev copy if it exists
const devBase = path.join(AD, 'samindra-dev');
if (fs.existsSync(devBase)) {
  for (const d of fs.readdirSync(devBase)) {
    const p = path.join(devBase, d, 'clients', 'hotel-veda', 'samindra.db');
    if (fs.existsSync(p)) cands.push(p);
  }
}

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, 'node_modules', 'sql.js', 'dist', f) });
  for (const p of cands) {
    try {
      const db = new SQL.Database(fs.readFileSync(p));
      const q = s => { try { const r = db.exec(s); return r[0] ? r[0].values[0][0] : 0; } catch { return '-'; } };
      const name = q("SELECT value FROM settings WHERE key='restaurant_name'");
      const inv = q('SELECT COUNT(*) FROM inventory_items');
      const liq = q('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1');
      const stocked = q('SELECT COUNT(*) FROM inventory_items WHERE current_stock<>0 OR store_stock<>0 OR counter_stock<>0');
      const moves = q('SELECT COUNT(*) FROM stock_movements');
      const menu = q('SELECT COUNT(*) FROM menu_items');
      const bills = q('SELECT COUNT(*) FROM bills');
      db.close();
      console.log(`${path.basename(p)}\n   ${name} | inv=${inv} liquor=${liq} stocked=${stocked} moves=${moves} menu=${menu} bills=${bills}`);
    } catch (e) {
      console.log(`${path.basename(p)}  READ FAIL ${e.message.slice(0, 50)}`);
    }
  }
})().catch(e => console.log('FAIL', e.message));
