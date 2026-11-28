// Hotel Veda — zero billing history + fix client credentials
// Usage: node _veda_reset_creds.js   (app MUST be closed)
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const initSqlJs = require('sql.js');

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-veda', 'samindra.db');
const SEED = path.join(__dirname, 'resources', 'seed', 'samindra.db');

// transactional tables to empty — mirrors sarovar fresh-reset pattern
const WIPE = [
  'bills', 'bill_items', 'payments', 'orders', 'order_items', 'order_v2_status',
  'kots', 'kot_items', 'bar_orders', 'bar_order_items', 'shifts',
  'stock_movements', 'daily_register_reports', 'daily_register_verifications',
  'idempotency_keys', 'audit_events', 'khata_transactions',
];

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, 'node_modules', 'sql.js', 'dist', f) });
  const open = f => new SQL.Database(fs.readFileSync(f));
  const all = (db, s, b) => { const p = db.prepare(s); if (b) p.bind(b); const o = []; while (p.step()) o.push(p.getAsObject()); p.free(); return o; };
  const run = (db, s, b) => { const p = db.prepare(s); p.run(b); p.free(); };

  // ---------- 1) credentials check on live DB ----------
  const db = open(DB);
  const users = all(db, 'SELECT id,name,email,role,pin,password_hash,is_active FROM users');
  console.log('--- LIVE USERS (before) ---');
  for (const u of users) {
    const pinTests = ['1122', '1234', '0000', '1111', '9999'];
    const pinHit = pinTests.find(p => { try { return bcrypt.compareSync(p, u.pin || ''); } catch { return false; } });
    const pwTests = ['Admin@123', 'admin123', 'Admin@1234', 'veda@123', 'Veda@123', 'password'];
    const pwHit = pwTests.find(p => { try { return bcrypt.compareSync(p, u.password_hash || ''); } catch { return false; } });
    console.log(`  #${u.id} ${u.name} <${u.email}> role=${u.role} active=${u.is_active} pin->${pinHit || 'no-match'} pwd->${pwHit || 'no-match'}`);
  }

  // ---------- 2) wipe billing history ----------
  let wiped = [];
  for (const t of WIPE) {
    try { const n = (all(db, `SELECT COUNT(*) c FROM "${t}"`)[0] || {}).c || 0; run(db, `DELETE FROM "${t}"`); if (n) wiped.push(`${t}:${n}`); }
    catch (e) { /* table may not exist */ }
  }
  try { run(db, 'UPDATE bill_sequences SET next_number = 1'); } catch (e) { }
  try { run(db, 'UPDATE tables SET status = \'available\', current_bill = NULL'); } catch (e) { }
  try { db.exec("DELETE FROM sqlite_sequence WHERE name IN ('bills','bill_items','payments','orders','order_items','kots','kot_items','bar_orders','bar_order_items','shifts','stock_movements','khata_transactions')"); } catch (e) { }
  console.log('--- WIPED ---', wiped.join(', ') || '(already empty)');

  // ---------- 3) set client credentials ----------
  const email = 'admin@hotelveda.local';
  const pwHash = bcrypt.hashSync('Admin@123', 10);
  const pinHash = bcrypt.hashSync('1122', 10);
  run(db, "UPDATE users SET email=?, password_hash=?, pin=?, is_active=1 WHERE role='owner' OR id=1", [email, pwHash, pinHash]);
  console.log('--- CREDS SET ---', email, '/ Admin@123 / PIN 1122');

  const after = all(db, 'SELECT COUNT(*) c FROM bills')[0].c;
  console.log('bills after:', after);
  fs.writeFileSync(DB, db.export());
  db.close();

  // ---------- 4) seed DB audit ----------
  const sd = open(SEED);
  const q = s => { try { const r = sd.exec(s); return r[0] ? r[0].values[0][0] : 0; } catch { return 'ERR'; } };
  console.log('--- SEED DB ---',
    'name=', q("SELECT value FROM settings WHERE key='restaurant_name'"),
    'v', q('SELECT MAX(version) FROM schema_version'),
    'users=', q('SELECT COUNT(*) FROM users'),
    'bills=', q('SELECT COUNT(*) FROM bills'),
    'menu=', q('SELECT COUNT(*) FROM menu_items'),
    'moves=', q('SELECT COUNT(*) FROM stock_movements'));
  console.log('seed users:', JSON.stringify(all(sd, 'SELECT name,email,role FROM users')));
  sd.close();
  console.log('DONE');
})().catch(e => { console.log('FAIL', e.message); process.exit(1); });
