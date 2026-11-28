const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const DB = path.join(process.env.APPDATA, 'samindra-dev', 'hotelbardost-app-c2a56036', 'clients', 'hotel-veda', 'samindra.db');

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, 'node_modules', 'sql.js', 'dist', f) });
  const db = new SQL.Database(fs.readFileSync(DB));
  const q = s => { try { const r = db.exec(s); return r[0] ? r[0].values[0][0] : 0; } catch { return '-'; } };
  console.log('name=', q("SELECT value FROM settings WHERE key='restaurant_name'"));
  console.log('inv=', q('SELECT COUNT(*) FROM inventory_items'),
    'liquor=', q('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1'),
    'stocked=', q('SELECT COUNT(*) FROM inventory_items WHERE current_stock<>0 OR store_stock<>0 OR counter_stock<>0'),
    'moves=', q('SELECT COUNT(*) FROM stock_movements'),
    'menu=', q('SELECT COUNT(*) FROM menu_items'),
    'bills=', q('SELECT COUNT(*) FROM bills'));
  const mv = db.exec('SELECT created_at, movement_type, reason, quantity FROM stock_movements ORDER BY created_at DESC LIMIT 10');
  if (mv[0]) mv[0].values.forEach(v => console.log('  mv:', v.join(' | ')));
  const it = db.exec('SELECT id, name, bottle_size_ml, current_stock, store_stock, counter_stock FROM inventory_items LIMIT 15');
  if (it[0]) it[0].values.forEach(v => console.log('  item:', v.join(' | ')));
  db.close();
})().catch(e => console.log('FAIL', e.message));
