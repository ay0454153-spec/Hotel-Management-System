// Final ship check: does ready DB carry client-backup users + settings intact?
const fs = require('fs');
const initSqlJs = require('sql.js');

const READY = 'C:/Users/sachR/Downloads/HotelRajdhani_Ready_19Nov2026.db';
const BACKUP = 'C:/Users/sachR/Downloads/hotelbardost-backup-1795082410658.db';

(async () => {
  const S = await initSqlJs();
  const ready = new S.Database(fs.readFileSync(READY));
  const bak = new S.Database(fs.readFileSync(BACKUP));
  const qr = s => { const r = ready.exec(s); return r.length ? r[0].values : []; };
  const qb = s => { const r = bak.exec(s); return r.length ? r[0].values : []; };

  console.log('=== USERS ===');
  console.log('READY:', JSON.stringify(qr('SELECT id,name,email,role,password_hash,COALESCE(pin,\'\') FROM users')));
  console.log('BACKUP:', JSON.stringify(qb('SELECT id,name,email,role,password_hash,COALESCE(pin,\'\') FROM users')));

  const stName = qr("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('app_settings','settings','kv_settings')")[0]?.[0]
    || qr("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%setting%'")[0]?.[0];
  console.log('\nsettings table:', stName);

  console.log('\n=== SETTINGS DIFF (ready vs backup) ===');
  const rs = new Map(qr(`SELECT key,value FROM ${stName}`));
  const bs = new Map(qb(`SELECT key,value FROM ${stName}`));
  const keys = new Set([...rs.keys(), ...bs.keys()]);
  let same = 0, diffs = [];
  for (const k of keys) {
    const a = rs.get(k), b = bs.get(k);
    if (JSON.stringify(a) === JSON.stringify(b)) same++;
    else diffs.push(`${k}: ready=${JSON.stringify(a)} backup=${JSON.stringify(b)}`);
  }
  console.log(`identical: ${same}/${keys.size}`);
  diffs.forEach(d => console.log('  DIFF', d));

  console.log('\n=== TRANSACTION COUNTS (ready) ===');
  for (const t of ['bills', 'bill_items', 'orders', 'order_items', 'stock_movements', 'purchase_entries', 'expenses', 'khata_transactions'])
    try { console.log(`  ${t}: ${qr(`SELECT COUNT(*) FROM ${t}`)[0][0]}`); } catch (e) { console.log(`  ${t}: (no table)`); }

  console.log('\n=== OTHER ===');
  console.log('  schema:', qr(`SELECT value FROM ${stName} WHERE key='schema_version'`)[0]?.[0] || qr('PRAGMA user_version')[0]?.[0]);
  console.log('  users:', qr('SELECT COUNT(*) FROM users')[0][0]);
  const miCols = qr('PRAGMA table_info(menu_items)').map(c => c[1]);
  const actCol = miCols.find(c => /^(is_active|active|enabled|status)$/i.test(c));
  console.log('  menu items:', qr('SELECT COUNT(*) FROM menu_items')[0][0], actCol ? `active(${actCol}): ${qr(`SELECT COUNT(*) FROM menu_items WHERE ${actCol}=1`)[0][0]}` : '(no active col)', '| cols:', miCols.join(','));
  console.log('  inventory:', qr('SELECT COUNT(*) FROM inventory_items')[0][0]);
  console.log('  integrity:', qr('PRAGMA integrity_check')[0][0]);
  console.log('  setup_complete:', rs.get('setup_complete'), '| restaurant:', rs.get('restaurant_name'), '| client_key:', rs.get('client_key'));
  ready.close(); bak.close();
})();
