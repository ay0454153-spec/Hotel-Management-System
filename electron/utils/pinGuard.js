// electron/utils/pinGuard.js
// Owner-PIN gate for privileged actions — shared by billing.js and tables.js.
// Same throttle convention as settings.js (renderer lockouts are cosmetic;
// DevTools can call IPC direct, so the guard must live server-side).
const { verifyPin } = require('./pinCrypto');
const pinAttempts = new Map(); // scopeKey -> { fails, lockedUntil }

function pinThrottleCheck(scope) {
  const rec = pinAttempts.get(scope);
  if (rec && rec.lockedUntil && Date.now() < rec.lockedUntil) {
    return Math.ceil((rec.lockedUntil - Date.now()) / 1000);
  }
  return 0;
}

function pinThrottleFail(scope) {
  const rec = pinAttempts.get(scope) || { fails: 0, lockedUntil: 0 };
  rec.fails += 1;
  if (rec.fails >= 5) { rec.fails = 0; rec.lockedUntil = Date.now() + 30000; }
  pinAttempts.set(scope, rec);
}

function pinThrottleReset(scope) { pinAttempts.delete(scope); }

// PIN must match an active owner account — renderer role is never trusted.
// Stored pins are bcrypt hashes after migration v61; verifyPin still accepts
// legacy plaintext rows so nothing locks out mid-migration.
function findOwnerByPin(db, pin) {
  if (!/^\d{4}$/.test(String(pin || ''))) return null;
  const stmt = db.prepare("SELECT id, name, pin FROM users WHERE role='owner' AND is_active=1");
  const owners = [];
  while (stmt.step()) owners.push(stmt.getAsObject());
  stmt.free();
  return owners.find(o => verifyPin(o.pin, pin)) || null;
}

module.exports = { pinThrottleCheck, pinThrottleFail, pinThrottleReset, findOwnerByPin };
