// database/phase7_customer_groups_migrations.js
// Phase 7 — Customer Groups (Khata organization layer).
//
// Groups are organizational metadata ONLY. They never carry balances,
// payments, or bills — group outstanding is always derived at runtime by
// summing member customers' existing Khata outstanding.
//
// Safety contract (matches project migration conventions):
//   - additive only (new table + one nullable column + one index)
//   - idempotent (CREATE IF NOT EXISTS / hasColumn guards)
//   - no historical rewrite: existing customers get group_id = NULL,
//     bills/payments/Khata totals are untouched
//   - no automatic membership inference — only explicit operator assignment

const MIGRATIONS = [
  {
    version: 27,
    description: 'Customer groups: customer_groups table + customers.group_id (Khata organization layer)',
    up: (db) => {
      // Organizational grouping for Khata customers. Flat labels only —
      // no company hierarchy, no financial meaning.
      db.run(`
        CREATE TABLE IF NOT EXISTS customer_groups (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
          updated_at TEXT DEFAULT NULL
        )
      `);

      // Optional current-state membership link. NULL = unassigned.
      // ON DELETE SET NULL keeps customers intact if a group row is removed.
      // Existing customers are NOT migrated into any group.
      const hasGroupId = (() => {
        const s = db.prepare('PRAGMA table_info(customers)');
        let found = false;
        while (s.step()) { if (s.getAsObject().name === 'group_id') found = true; }
        s.free();
        return found;
      })();
      if (!hasGroupId) {
        db.run('ALTER TABLE customers ADD COLUMN group_id INTEGER DEFAULT NULL REFERENCES customer_groups(id) ON DELETE SET NULL');
      }

      db.run('CREATE INDEX IF NOT EXISTS idx_customers_group ON customers(group_id)');
    }
  }
];

module.exports = { MIGRATIONS };
