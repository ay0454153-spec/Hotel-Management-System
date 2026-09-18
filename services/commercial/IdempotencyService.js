// services/commercial/IdempotencyService.js
// Local idempotency-key registry for commercial transactions.

const { BaseService } = require('./BaseService');
const { duplicateRequest } = require('./domain-errors');

class IdempotencyService extends BaseService {
  ensureTable() {
    this._exec(`
      CREATE TABLE IF NOT EXISTS commercial_idempotency_keys (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        key TEXT NOT NULL UNIQUE,
        type TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
      )
    `);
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
}

module.exports = { IdempotencyService };
