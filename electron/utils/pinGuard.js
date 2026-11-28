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

// A wrong PIN is a signal, not noise — leave a trace. Best-effort: audit
// failure must never change the gate's verdict.
function auditPinFail(db, scope, which) {
  try {
    const { writeAudit } = require('./audit');
    let actor = null;
    try { actor = require('./session').getActor(); } catch (_) { /* no session */ }
    writeAudit(db, {
      actorId: actor?.id ?? null, actorName: actor?.name ?? null,
      action: 'pin_fail', entityType: 'pin',
      entityLabel: scope, detail: which === 'txn' ? 'transaction PIN' : 'owner PIN',
    });
  } catch (_) { /* audit table absent on old schemas */ }
}

const bcrypt = require('bcryptjs');

// Newer client lineages store the PIN bcrypt-hashed in users.pin; older
// DBs still carry the 4-digit plaintext. pinMatches accepts either form so
// a DB moved between builds keeps working on both sides.
function isBcryptPin(v) { return typeof v === 'string' && /^\$2[aby]\$/.test(v); }

function pinMatches(stored, given) {
  if (stored == null || given == null) return false;
  if (isBcryptPin(stored)) {
    try { return bcrypt.compareSync(String(given), stored); } catch (_) { return false; }
  }
  return String(stored) === String(given);
}

// Always write the hashed form — readable by every lineage that stores
// users.pin as bcrypt, and by pinMatches above for plaintext readers.
function hashPin(pin) { return bcrypt.hashSync(String(pin), 10); }

// PIN must match an active owner account — renderer role is never trusted.
function findOwnerByPin(db, pin) {
  if (!/^\d{4}$/.test(String(pin || ''))) return null;
  const stmt = db.prepare("SELECT id, name, pin FROM users WHERE role='owner' AND is_active=1");
  const owners = [];
  while (stmt.step()) owners.push(stmt.getAsObject());
  stmt.free();
  const hit = owners.find((o) => pinMatches(o.pin, pin));
  return hit ? { id: hit.id, name: hit.name } : null;
}

// One-call owner-PIN gate for destructive IPC actions — throttled per
// scope, same convention as settings.js/billing.js privileged channels.
// Returns { ok: true, owner } or { ok: false, error, lockedFor? } so the
// handler can bail before any state change.
function requireOwnerPin(db, pin, scope) {
  const lockedFor = pinThrottleCheck(scope);
  if (lockedFor > 0) {
    return { ok: false, error: `Too many attempts. Try again in ${lockedFor}s`, lockedFor };
  }
  const owner = findOwnerByPin(db, pin);
  if (!owner) {
    pinThrottleFail(scope);
    return { ok: false, error: 'Incorrect owner PIN' };
  }
  pinThrottleReset(scope);
  return { ok: true, owner };
}

// ---------------------------------------------------------------------------
// Transaction PIN — a SECOND pin the owner configures in Settings, deliberately
// different from every login PIN. Once settings.txn_pin_hash exists it is THE
// gate for privileged in-app transactions (void, returns, stock correction,
// resets…); owner login pins no longer authorize those actions.
// Unconfigured DBs keep the legacy owner-PIN behaviour so upgrades never
// lock anyone out mid-migration.
// ---------------------------------------------------------------------------
function getTxnPinHash(db) {
  try {
    const s = db.prepare("SELECT value FROM settings WHERE key='txn_pin_hash'");
    const row = s.step() ? s.getAsObject() : null;
    s.free();
    const v = String(row?.value || '').trim();
    return v || null;
  } catch (_) {
    return null;
  }
}

// Same contract as requireOwnerPin — { ok, owner, error, lockedFor } — so
// handlers swap one symbol and keep their audit/audit-actor code. In txn mode
// the approver is the shared PIN itself; `owner` carries the logged-in session
// actor for audit attribution (falls back to empty when no session).
function requireTxnPin(db, pin, scope) {
  const lockedFor = pinThrottleCheck(scope);
  if (lockedFor > 0) {
    return { ok: false, error: `Too many attempts. Try again in ${lockedFor}s`, lockedFor };
  }
  const hash = getTxnPinHash(db);
  if (!hash) return requireOwnerPin(db, pin, scope);
  if (!pinMatches(hash, pin)) {
    pinThrottleFail(scope);
    auditPinFail(db, scope, 'txn');
    return { ok: false, error: 'Incorrect transaction PIN' };
  }
  pinThrottleReset(scope);
  let actor = null;
  try { actor = require('./session').getActor(); } catch (_) { /* session unavailable */ }
  return { ok: true, owner: actor || { id: null, name: null }, txn: true };
}

module.exports = { pinThrottleCheck, pinThrottleFail, pinThrottleReset, findOwnerByPin, requireOwnerPin, requireTxnPin, getTxnPinHash, pinMatches, hashPin };
