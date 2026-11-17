// services/commercial/BaseService.js
// Shared base for V2 commercial domain services.

class BaseService {
  constructor(db) {
    if (!db) throw new Error('A sql.js Database instance is required');
    this.db = db;
  }

  _one(sql, params = []) {
    const stmt = this.db.prepare(sql);
    stmt.bind(params);
    const hasRow = stmt.step();
    const row = hasRow ? stmt.getAsObject() : null;
    stmt.free();
    return row;
  }

  _all(sql, params = []) {
    const stmt = this.db.prepare(sql);
    stmt.bind(params);
    const rows = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    stmt.free();
    return rows;
  }

  _exec(sql, params = []) {
    return this.db.run(sql, params);
  }

  _lastId() {
    const r = this._one('SELECT last_insert_rowid() as id');
    return r ? r.id : null;
  }

  _hasColumn(table, column) {
    const rows = this._all(`PRAGMA table_info(${table})`);
    return rows.some(r => r.name === column);
  }

  _hasTable(table) {
    const row = this._one(
      "SELECT name FROM sqlite_master WHERE type='table' AND name = ?",
      [table]
    );
    return !!row;
  }

  // Open reporting period for stamping money-ledger rows (payments,
  // sales_returns). Lazily creates the first one — period open/close stays
  // owned by the recon flow; writers only need "which period is now".
  // NULL when the schema predates reporting_periods.
  _currentPeriodId() {
    if (!this._hasTable('reporting_periods')) return null;
    const open = this._one(
      "SELECT period_id FROM reporting_periods WHERE state = 'open' ORDER BY period_id DESC LIMIT 1"
    );
    if (open) return open.period_id;
    const first = this._one('SELECT MIN(paid_at) AS s FROM bills');
    const start = (first && first.s) || new Date().toISOString().slice(0, 19).replace('T', ' ');
    this._exec(
      "INSERT INTO reporting_periods (started_at, state, created_at) VALUES (?, 'open', datetime('now','localtime'))",
      [start]
    );
    return this._lastId();
  }

  _inTransaction(fn) {
    const already = this.db._inTx;
    if (!already) {
      this.db.run('BEGIN');
      this.db._inTx = true;
    }
    try {
      const result = fn();
      if (!already) {
        this.db.run('COMMIT');
        this.db._inTx = false;
      }
      return result;
    } catch (e) {
      if (!already) {
        try { this.db.run('ROLLBACK'); } catch (_) {}
        this.db._inTx = false;
      }
      throw e;
    }
  }
}

module.exports = { BaseService };
