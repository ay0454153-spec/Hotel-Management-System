// One-off: insert a waiter user into a client DB file.
// The app must be CLOSED — sql.js keeps the DB in memory and saveDb()
// would clobber a file-level write made while the app is running.
const path = require('path');
const fs = require('fs');
const initSqlJs = require('sql.js');
const bcrypt = require('bcryptjs');

const CLIENT = process.argv[2] || 'hotel-deepali';
const NAME = process.argv[3] || 'Ravi Waiter';
const EMAIL = process.argv[4] || 'ravi.waiter@local';
const PASS = process.argv[5] || 'waiter123';
const PIN = process.argv[6] || '1234';

const dbPath = path.join(process.env.APPDATA, 'samindra', 'clients', CLIENT, 'samindra.db');
if (!fs.existsSync(dbPath)) { console.error('DB not found:', dbPath); process.exit(1); }

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(dbPath));

  const chk = db.prepare('SELECT id FROM users WHERE email=?');
  chk.bind([EMAIL]);
  const exists = chk.step() ? chk.getAsObject() : null;
  chk.free();
  if (exists) { console.log('Already exists id=' + exists.id); process.exit(0); }

  const hash = bcrypt.hashSync(PASS, 10);
  const pinHash = bcrypt.hashSync(PIN, 10);
  // pin column exists since migration v61; is_active defaults to 1 in schema
  const st = db.prepare('INSERT INTO users (name, email, password_hash, role, pin, is_active) VALUES (?,?,?,?,?,1)');
  try { st.run([NAME, EMAIL, hash, 'waiter', pinHash]); }
  catch (e) {
    // pin column absent on this DB — fall back without it
    const st2 = db.prepare('INSERT INTO users (name, email, password_hash, role, is_active) VALUES (?,?,?,?,1)');
    st2.run([NAME, EMAIL, hash, 'waiter']); st2.free();
  }
  st.free();
  const id = db.exec('SELECT last_insert_rowid() i')[0].values[0][0];
  fs.writeFileSync(dbPath, db.export());
  console.log(`Waiter added: id=${id} name="${NAME}" email=${EMAIL} pin=${PIN} pass=${PASS} -> ${dbPath}`);
})();
