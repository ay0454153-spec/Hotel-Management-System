// scripts/_verify_pin.js — test candidate PINs against the stored hash (read-only)
const { loadProdCopy, one } = require('../tests/db-helpers');
const bcrypt = require('bcryptjs');
const path = require('path');
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
(async () => {
  const db = await loadProdCopy(DB);
  const u = one(db, `SELECT id, name, pin FROM users WHERE is_active=1`);
  if (!u) return console.log('no active users');
  console.log(`user #${u.id} ${u.name}, pin ${u.pin.slice(0, 7)}...`);
  for (const candidate of ['1122', '1234', '0000', '1111', '2222', '9999', '1478', '2580']) {
    const ok = bcrypt.compareSync(candidate, u.pin);
    console.log(`  ${candidate} -> ${ok ? 'MATCH' : 'no'}`);
  }
})().catch(e => console.log('ERR ' + e.message));
