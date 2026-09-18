// Fix Chicken Masala duplicate + clear dangling FK refs. Dry-run default.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');
const DB = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'samindra.db');
const APPLY = process.argv.includes('--apply');

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  const db = new SQL.Database(fs.readFileSync(DB));
  const all = (s, p) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };
  const one = (s, p) => { const v = all(s, p); return v.length ? v[0] : null; };
  const scalar = (s, p) => { const r = one(s, p); return r ? r[0] : null; };

  console.log('=== chicken masala items ===');
  all(`SELECT mi.id, mi.name, mi.category_id, c.name cat, mi.price, mi.is_available FROM menu_items mi LEFT JOIN categories c ON c.id=mi.category_id WHERE lower(mi.name)='chicken masala'`).forEach(r => console.log(' ', JSON.stringify(r)));

  console.log('=== order_items cols ===');
  console.log(' ', all('PRAGMA table_info(order_items)').map(r => r[1]).join(', '));
  console.log('=== bill_items cols ===');
  console.log(' ', all('PRAGMA table_info(bill_items)').map(r => r[1]).join(', '));

  const dangleBI = scalar('SELECT COUNT(*) FROM bill_items WHERE menu_item_id IS NOT NULL AND menu_item_id NOT IN (SELECT id FROM menu_items)');
  const dangleOI = scalar('SELECT COUNT(*) FROM order_items WHERE menu_item_id IS NOT NULL AND menu_item_id NOT IN (SELECT id FROM menu_items)');
  console.log(`dangling: bill_items=${dangleBI} order_items=${dangleOI}`);

  if (APPLY) {
    db.run('BEGIN');
    // keep SPECIAL NON VEG (main course), deactivate the NON VEG STARTER duplicate
    const starter = one(`SELECT mi.id FROM menu_items mi JOIN categories c ON c.id=mi.category_id WHERE lower(mi.name)='chicken masala' AND c.name='NON VEG STARTER' AND mi.is_available=1`);
    if (starter) { db.run('UPDATE menu_items SET is_available=0 WHERE id=?', [starter[0]]); console.log('deactivated NON VEG STARTER Chicken Masala id=' + starter[0]); }
    db.run('UPDATE bill_items SET menu_item_id=NULL WHERE menu_item_id IS NOT NULL AND menu_item_id NOT IN (SELECT id FROM menu_items)');
    db.run('UPDATE order_items SET menu_item_id=NULL WHERE menu_item_id IS NOT NULL AND menu_item_id NOT IN (SELECT id FROM menu_items)');
    db.run('COMMIT');
    console.log('fk violations now:', all('PRAGMA foreign_key_check').length);
    console.log('chicken masala available:', scalar(`SELECT COUNT(*) FROM menu_items WHERE lower(name)='chicken masala' AND is_available=1`));
    fs.writeFileSync(DB, Buffer.from(db.export()));
    console.log('DB WRITTEN');
  } else console.log('\nDRY RUN — re-run with --apply');
  db.close();
})();
