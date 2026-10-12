// electron/utils/pinGuard.js
// Owner-PIN gate for privileged actions — shared by billing.js and tables.js.
// Same throttle convention as settings.js (renderer lockouts are cosmetic;
// DevTools can call IPC direct, so the guard must live server-side).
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
function findOwnerByPin(db, pin) {
  if (!/^\d{4}$/.test(String(pin || ''))) return null;
  const stmt = db.prepare("SELECT id, name FROM users WHERE role='owner' AND is_active=1 AND pin=?");
  stmt.bind([String(pin)]);
  const row = stmt.step() ? stmt.getAsObject() : null;
  stmt.free();
  return row || null;
}

module.exports = { pinThrottleCheck, pinThrottleFail, pinThrottleReset, findOwnerByPin };
