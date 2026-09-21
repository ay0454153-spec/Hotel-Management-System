// database/phase8_excise_exempt_migrations.js
// Phase 8 — Direct (no-TP) liquor purchases.
//
// Some liquor is bought directly from a wine shop / retail outlet with no
// Transport Permit. These purchases must update stock like any other but must
// NOT appear in the excise register (FLR-1A/2A/3A daily + FLR-4 monthly).
//
// Design: a flag on purchases, evaluated at report time. The excise register
// is derived from stock_movements — exempt purchases' movements are excluded
// from the on-date buckets (receipts/sales/TP details) but kept in the
// after-date buckets, so opening/closing math stays internally consistent and
// the exempt stock silently merges into opening stock.
//
// Safety contract (matches project migration conventions):
//   - additive only (one column, DEFAULT 0)
//   - idempotent (hasColumn guard)
//   - no historical rewrite: every existing purchase stays excise-visible

function hasColumn(db, tableName, columnName) {
  const res = db.exec(`PRAGMA table_info(${tableName})`);
  if (!res[0]) return false;
  return res[0].values.some(r => r[1] === columnName);
}

const MIGRATIONS = [
  {
    version: 28,
    description: 'Direct purchases: purchases.excise_exempt flag (stock updates, excise register excludes)',
    up: (db) => {
      if (!hasColumn(db, 'purchases', 'excise_exempt')) {
        db.run('ALTER TABLE purchases ADD COLUMN excise_exempt INTEGER NOT NULL DEFAULT 0');
      }
    }
  }
];

module.exports = { MIGRATIONS };
