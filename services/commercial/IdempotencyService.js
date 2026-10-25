// services/commercial/IdempotencyService.js
// Local idempotency-key registry for commercial transactions.
//
// Two generations coexist:
//   - assertUnique(key, type): legacy bill-generation path — duplicate keys
//     throw DUPLICATE_REQUEST (a failure-shaped response).
//   - replayOrReserve / storeResult: retry-safe path — the serialized result
//     is stored with the key so a retried mutation gets its original response
//     back (e.g. the ticket/bill it already created) instead of a failure.

const { BaseService } = require('./BaseService');
const { duplicateRequest, CommercialDomainError } = require('./domain-errors');
const crypto = require('crypto');

function hashRequest(payload) {
  // Canonical-ish stable stringify (sorted keys, one level deep is enough for
  // our payloads — arrays keep order). Used only to detect a key reused with
  // a DIFFERENT request, which is a client bug.
  const norm = (v) => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(norm);
    return Object.keys(v).sort().reduce((o, k) => { o[k] = norm(v[k]); return o; }, {});
  };
  return crypto.createHash('sha256').update(JSON.stringify(norm(payload))).digest('hex');
}

class IdempotencyService extends BaseService {
  ensureTable() {
    this._exec(`
      CREATE TABLE IF NOT EXISTS commercial_idempotency_keys (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        key TEXT NOT NULL UNIQUE,
        type TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
        result TEXT,
        request_hash TEXT
      )
    `);
    // Legacy tables (created before Phase 0) lack result/request_hash.
    try { this._exec('ALTER TABLE commercial_idempotency_keys ADD COLUMN result TEXT'); } catch (_) {}
    try { this._exec('ALTER TABLE commercial_idempotency_keys ADD COLUMN request_hash TEXT'); } catch (_) {}
  }

  hasKey(key) {
    this.ensureTable();
    const r = this._one('SELECT id FROM commercial_idempotency_keys WHERE key = ?', [key]);
    return !!r;
  }

  recordKey(key, type = 'bill') {
    this.ensureTable();
    this._exec('INSERT INTO commercial_idempotency_keys (key, type) VALUES (?, ?)', [key, type]);
    return this._lastId();
  }

  assertUnique(key, type = 'bill') {
    if (this.hasKey(key)) throw duplicateRequest(key);
    return this.recordKey(key, type);
  }

  // Retry-safe claim. Returns { replay:true, result } when the key was already
  // committed with a stored result; { replay:false } when the key is fresh and
  // now reserved. Throws IDEMPOTENCY_CONFLICT when the key was used with a
  // different request payload; duplicateRequest for a legacy key that has no
  // stored result to replay.
  replayOrReserve(key, type, payload) {
    this.ensureTable();
    const row = this._one('SELECT result, request_hash FROM commercial_idempotency_keys WHERE key = ?', [key]);
    if (row) {
      const reqHash = hashRequest(payload);
      if (row.request_hash && row.request_hash !== reqHash) {
        throw new CommercialDomainError(
          'IDEMPOTENCY_CONFLICT',
          'Idempotency key was already used with a different request',
          { key }
        );
      }
      if (row.result != null) {
        let parsed = null;
        try { parsed = JSON.parse(row.result); } catch (_) { parsed = null; }
        return { replay: true, result: parsed };
      }
      // Key reserved by an older path with no stored result — keep legacy
      // duplicate behavior.
      throw duplicateRequest(key);
    }
    const reqHash = hashRequest(payload);
    this._exec(
      'INSERT INTO commercial_idempotency_keys (key, type, request_hash) VALUES (?, ?, ?)',
      [key, type, reqHash]
    );
    return { replay: false };
  }

  // Attach the serialized outcome to a previously reserved key.
  storeResult(key, result) {
    this.ensureTable();
    this._exec('UPDATE commercial_idempotency_keys SET result = ? WHERE key = ?',
      [JSON.stringify(result), key]);
  }
}

module.exports = { IdempotencyService, hashRequest };
