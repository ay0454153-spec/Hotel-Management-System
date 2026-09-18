// database/phase6_billsequence_migrations.js
// Corrective migration: canonical bill-number sequence.
//
// Defect fixed: migration 17 seeded `bill_sequences` with prefix 'B-' while the
// configured `settings.bill_prefix` is 'BILL', and it derived next_number via
// SUBSTR(bill_number,3) which assumed the 'B-' format — so it computed 1 despite
// existing 'BILL-XXXX' bills. Result: allocateNextBillNumber('BILL') found no row
// -> 'BillSequence BILL not found', blocking all billing.
//
// Canonical convention (matches existing production bills):
//   stored prefix (display form) : 'BILL-'   (includes the separator)
//   generated bill_number        : 'BILL-0036'  ->  `${prefix}${n, min 4 digits}`
//
// This migration is idempotent and safe on: empty DBs, DBs with bills, DBs where
// the sequence row already exists, and repeat runs. It never rewrites existing
// bill rows or bill numbers — it only (re)establishes the sequence counter.

const MIGRATIONS = [
  {
    version: 26,
    description: 'Canonical bill-number sequence: align bill_sequences with configured bill_prefix and derive next_number from existing bills',
    up: (db) => {
      // Ensure the table exists (created by migration 17; guarded for safety on
      // any DB that reached this version without it).
      db.run(`
        CREATE TABLE IF NOT EXISTS bill_sequences (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          prefix TEXT NOT NULL DEFAULT 'BILL',
          next_number INTEGER NOT NULL DEFAULT 1,
          updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        )
      `);

      const readSetting = (key) => {
        try {
          const s = db.prepare('SELECT value FROM settings WHERE key=?');
          s.bind([key]);
          const v = s.step() ? s.getAsObject().value : null;
          s.free();
          return v;
        } catch (_) { return null; }
      };

      // Canonical stored prefix is the DISPLAY form ending in the separator
      // ('BILL-'), matching the allocator's normalized form and the existing
      // 'BILL-XXXX' bill format. Strip any trailing dashes then re-add exactly one.
      let prefix = (String(readSetting('bill_prefix') || 'BILL').replace(/-+$/, '') || 'BILL') + '-';

      // Configured starting number (default 1).
      let startNum = parseInt(readSetting('bill_starting_number'), 10);
      if (!Number.isFinite(startNum) || startNum < 1) startNum = 1;

      // Highest existing bill number matching '<prefix><digits>' (e.g. 'BILL-0035').
      let maxExisting = 0;
      try {
        const re = new RegExp('^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\d+)$');
        const stmt = db.prepare('SELECT bill_number FROM bills WHERE bill_number LIKE ?');
        stmt.bind([prefix + '%']);
        while (stmt.step()) {
          const m = re.exec(String(stmt.getAsObject().bill_number || ''));
          if (m) {
            const n = parseInt(m[1], 10);
            if (Number.isFinite(n) && n > maxExisting) maxExisting = n;
          }
        }
        stmt.free();
      } catch (_) { /* bills table absent on a fresh schema */ }

      // Preserve the highest of: derived-from-bills, already-stored sequence, and
      // the configured starting number. Never go backwards.
      let existingSeq = 0;
      try {
        const s = db.prepare('SELECT next_number FROM bill_sequences WHERE prefix=?');
        s.bind([prefix]);
        if (s.step()) existingSeq = Number(s.getAsObject().next_number) || 0;
        s.free();
      } catch (_) {}

      const nextNumber = Math.max(maxExisting + 1, existingSeq, startNum, 1);

      // Enforce a single canonical prefix: drop any divergent rows (e.g. the
      // vestigial 'B-' seed), then upsert the canonical row.
      try {
        const d = db.prepare('DELETE FROM bill_sequences WHERE prefix != ?');
        d.run([prefix]);
        d.free();
      } catch (_) {}

      const ex = db.prepare('SELECT id FROM bill_sequences WHERE prefix=?');
      ex.bind([prefix]);
      const has = ex.step();
      ex.free();
      if (has) {
        const u = db.prepare("UPDATE bill_sequences SET next_number=?, updated_at=datetime('now','localtime') WHERE prefix=?");
        u.run([nextNumber, prefix]);
        u.free();
      } else {
        const i = db.prepare("INSERT INTO bill_sequences (prefix, next_number, updated_at) VALUES (?, ?, datetime('now','localtime'))");
        i.run([prefix, nextNumber]);
        i.free();
      }
    }
  }
];

module.exports = { MIGRATIONS };
