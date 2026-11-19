const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const devDb = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-rajdhani', 'samindra.db');
const clientDb = process.argv[2] || 'C:/Users/sachR/Downloads/hotelbardost-backup-1795082410658.db';

const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

(async () => {
  const SQL = await initSqlJs();
  const A = new SQL.Database(fs.readFileSync(devDb));     // dev machine
  const B = new SQL.Database(fs.readFileSync(clientDb));  // client backup
  const q = (db, s) => { const r = db.exec(s); return r.length ? r[0].values : []; };

  const aNames = new Set(q(A, 'SELECT name FROM inventory_items').map(r => norm(r[0])));
  const bNames = q(B, 'SELECT name FROM inventory_items').map(r => r[0]);
  let m = 0; const un = [];
  for (const n of bNames) { if (aNames.has(norm(n))) m++; else un.push(n); }
  console.log('client inv matched in dev-DB:', m, '/', bNames.length);
  console.log('unmatched client items:', un.join(' | '));

  const aMenu = new Set(q(A, 'SELECT name FROM menu_items').map(r => norm(r[0])));
  const bMenu = q(B, 'SELECT name FROM menu_items').map(r => r[0]);
  let mm = 0; const unM = [];
  for (const n of bMenu) { if (aMenu.has(norm(n))) mm++; else unM.push(n); }
  console.log('client menu matched:', mm, '/', bMenu.length);
  console.log('unmatched client menu:', unM.join(' | '));

  const one = (db, s) => { const v = q(db, s); return v.length ? v[0][0] : null; };
  console.log('dev null bottle_size liquor:', one(A, 'SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1 AND bottle_size_ml IS NULL'));
  console.log('client null bottle_size liquor:', one(B, 'SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1 AND bottle_size_ml IS NULL'));
  console.log('client excise nulls:', one(B, 'SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1 AND excise_class IS NULL'));
  console.log('client pegged menu:', one(B, 'SELECT COUNT(*) FROM menu_items WHERE peg_size_ml IS NOT NULL'));
  console.log('dev pegged menu:', one(A, 'SELECT COUNT(*) FROM menu_items WHERE peg_size_ml IS NOT NULL'));
  console.log('client menu linked:', one(B, 'SELECT COUNT(*) FROM menu_items WHERE inventory_item_id IS NOT NULL'));
  console.log('client menu_items sample:');
  for (const r of q(B, 'SELECT name, price, peg_size_ml, inventory_item_id FROM menu_items ORDER BY name LIMIT 30')) console.log('  ' + r.join(' | '));
})().catch(e => console.log('ERR', e.message));
