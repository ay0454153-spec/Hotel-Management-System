// database/phase5_purchase_migrations.js
// Phase 5 — Atomic purchase + stock integration (version 18)
// 1. Rebuilds `purchases` so status CHECK allows 'cancelled' (keeps 'paid' for V1 compat).
// 2. Adds stock_movements.purchase_item_id for purchase-item-level movement linkage.
// Idempotent: safe to run on databases that already have these changes.

function hasColumn(db, tableName, columnName) {
  const stmt = db.prepare(`PRAGMA table_info(${tableName})`);
  let found = false;
  while (stmt.step()) {
    const row = stmt.getAsObject();
    if (row.name === columnName) {
      found = true;
      break;
    }
  }
  stmt.free();
  return found;
}

function tableSql(db, tableName) {
  const stmt = db.prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name=?`);
  stmt.bind([tableName]);
  const hasRow = stmt.step();
  const row = hasRow ? stmt.getAsObject() : null;
  stmt.free();
  return row ? String(row.sql || '') : '';
}

const MIGRATIONS = [
  {
    version: 18,
    description: 'V2 purchase: allow cancelled status, add stock_movements.purchase_item_id linkage',
    up: (db) => {
      // 1. purchases: rebuild with 'cancelled' in status CHECK if not already present
      const sql = tableSql(db, 'purchases');
      if (sql && !sql.includes("'cancelled'")) {
        db.run(`
          CREATE TABLE purchases_v2 (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
            invoice_number TEXT DEFAULT '',
            tp_number TEXT DEFAULT '',
            tp_date TEXT DEFAULT '',
            invoice_date TEXT DEFAULT (date('now','localtime')),
            due_date TEXT DEFAULT '',
            subtotal REAL DEFAULT 0,
            tax_amount REAL DEFAULT 0,
            total_amount REAL DEFAULT 0,
            status TEXT DEFAULT 'draft' CHECK(status IN ('draft','confirmed','paid','cancelled')),
            notes TEXT DEFAULT '',
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            created_by INTEGER REFERENCES users(id) ON DELETE SET NULL
          )
        `);
        db.run(`
          INSERT INTO purchases_v2 (
            id, supplier_id, invoice_number, tp_number, tp_date, invoice_date,
            due_date, subtotal, tax_amount, total_amount, status, notes,
            created_at, created_by
          )
          SELECT
            id, supplier_id, invoice_number, tp_number, tp_date, invoice_date,
            due_date, subtotal, tax_amount, total_amount, status, notes,
            created_at, created_by
          FROM purchases
        `);
        db.run(`DROP TABLE purchases`);
        db.run(`ALTER TABLE purchases_v2 RENAME TO purchases`);
      }

      // 2. stock_movements: purchase_item_id linkage
      if (!hasColumn(db, 'stock_movements', 'purchase_item_id')) {
        db.run(`ALTER TABLE stock_movements ADD COLUMN purchase_item_id INTEGER DEFAULT NULL`);
      }
    }
  }
];

module.exports = { MIGRATIONS };
