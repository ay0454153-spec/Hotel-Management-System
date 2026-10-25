// electron/utils/pinCrypto.js
// Hashed PIN storage + verification. Pins are 4-digit numeric; they are
// stored bcrypt-hashed (same scheme as passwords). Verification accepts a
// stored value that may still be plaintext (pre-migration or seed DBs that
// have not run migration v61 yet) and falls back to equality so legacy rows
// keep working until the migration hashes them.

const bcrypt = require('bcryptjs');

function isHashedPin(stored) {
  return typeof stored === 'string' && stored.startsWith('$2');
}

function hashPin(pin) {
  return bcrypt.hashSync(String(pin), 10);
}

// stored: users.pin value (hash or legacy plaintext). pin: submitted pin.
function verifyPin(stored, pin) {
  if (stored == null || stored === '' || pin == null) return false;
  const s = String(stored);
  if (isHashedPin(s)) {
    try { return bcrypt.compareSync(String(pin), s); } catch (_) { return false; }
  }
  // Legacy plaintext row — constant-shape comparison on strings.
  return s === String(pin);
}

// Verify a submitted pin against a set of stored pin values (the
// owner-any-match pattern used by privileged-operation gates).
function verifyPinAgainst(storedPins, pin) {
  return (storedPins || []).some(stored => verifyPin(stored, pin));
}

module.exports = { isHashedPin, hashPin, verifyPin, verifyPinAgainst };
