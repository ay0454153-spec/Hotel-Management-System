// database/phase10_daily_register_migrations.js
// Phase 10 — Daily Bar Register (physical stock & sales day book).
//
// Three tables:
//   daily_register_items        — owner/manager-approved SKU catalogue (the
//                                 register only tracks these items)
//   daily_stock_verifications   — one row per (business_date, item): system vs
//                                 physical closing, variance, reason, lifecycle
//   daily_register_reports      — one row per business_date: day status
//                                 (draft/verified/closed/stale) + dataset hash
//                                 used for change detection
//
// Safety contract (matches project migration conventions):
//   - additive only (new tables, no ALTERs to live tables)
//   - idempotent (IF NOT EXISTS everywhere)
//   - version 90 > every live client stamp (deepali 84, prince 78, sarovar 85 —
//     divergent lineage means anything <= their stamp is silently skipped)

const MIGRATIONS = [
  {
    version: 90,
    description: 'Daily bar register — catalogue, per-day verifications, day lifecycle',
    up: (db) => {
      db.run(`
        CREATE TABLE IF NOT EXISTS daily_register_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          inventory_item_id INTEGER NOT NULL UNIQUE REFERENCES inventory_items(id) ON DELETE CASCADE,
          sort_order INTEGER NOT NULL DEFAULT 0,
          active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT DEFAULT (datetime('now','localtime')),
          created_by INTEGER
        )
      `);
      db.run(`CREATE INDEX IF NOT EXISTS idx_dri_active ON daily_register_items(active, sort_order)`);

      db.run(`
        CREATE TABLE IF NOT EXISTS daily_stock_verifications (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          business_date TEXT NOT NULL,
          inventory_item_id INTEGER NOT NULL,
          system_closing REAL NOT NULL,
          physical_closing REAL NOT NULL,
          variance REAL NOT NULL,
          reason TEXT NOT NULL DEFAULT '',
          status TEXT CHECK(status IN ('draft','verified','corrected')) DEFAULT 'draft',
          correction_movement_id INTEGER REFERENCES stock_movements(id) ON DELETE SET NULL,
          verified_by INTEGER,
          verified_at TEXT,
          approved_by INTEGER,
          approved_at TEXT,
          idempotency_key TEXT,
          dataset_hash TEXT,
          created_at TEXT DEFAULT (datetime('now','localtime')),
          updated_at TEXT,
          UNIQUE(business_date, inventory_item_id)
        )
      `);
      db.run(`CREATE INDEX IF NOT EXISTS idx_dsv_date ON daily_stock_verifications(business_date)`);
      db.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_dsv_idem ON daily_stock_verifications(idempotency_key) WHERE idempotency_key IS NOT NULL`);

      db.run(`
        CREATE TABLE IF NOT EXISTS daily_register_reports (
          business_date TEXT PRIMARY KEY,
          status TEXT CHECK(status IN ('draft','verified','closed','stale')) DEFAULT 'draft',
          dataset_hash TEXT,
          verified_by INTEGER,
          verified_at TEXT,
          closed_by INTEGER,
          closed_at TEXT,
          notes TEXT DEFAULT '',
          created_at TEXT DEFAULT (datetime('now','localtime')),
          updated_at TEXT
        )
      `);
    }
  }
];

module.exports = { MIGRATIONS };
