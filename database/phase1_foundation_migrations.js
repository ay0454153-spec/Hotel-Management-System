// database/phase1_foundation_migrations.js
// Phase 1 — V2 foundation migration (version 17)
// Creates V2 schema foundation, backfills from V1, and preserves all historical data.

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

function safeJson(obj) {
  try { return JSON.stringify(obj); } catch (e) { return '{}'; }
}

const MIGRATIONS = [
  {
    version: 17,
    description: 'V2 foundation: bill_sequences, bill_items, payments, stock linkage, legacy anomaly registry',
    up: (db) => {
      try {
        // 1. bill_sequences
        db.run(`
          CREATE TABLE IF NOT EXISTS bill_sequences (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            prefix TEXT NOT NULL DEFAULT 'B-',
            next_number INTEGER NOT NULL DEFAULT 1,
            updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
          )
        `);

        // Initialize next_number from existing bills
        const initStmt = db.prepare(`
          SELECT COALESCE(MAX(CAST(SUBSTR(bill_number, 3) AS INTEGER)), 0) + 1 AS n
          FROM bills
          WHERE bill_number LIKE 'B-%'
        `);
        initStmt.step();
        const nextNumber = initStmt.getAsObject().n || 1;
        initStmt.free();

        db.run(`
          INSERT INTO bill_sequences (prefix, next_number)
          SELECT 'B-', ?
          WHERE NOT EXISTS (SELECT 1 FROM bill_sequences)
        `, [nextNumber]);

        // 2. bills: add billed_at, is_voided
        if (!hasColumn(db, 'bills', 'billed_at')) {
          db.run(`ALTER TABLE bills ADD COLUMN billed_at TEXT DEFAULT NULL`);
        }
        if (!hasColumn(db, 'bills', 'is_voided')) {
          db.run(`ALTER TABLE bills ADD COLUMN is_voided INTEGER NOT NULL DEFAULT 0`);
        }

        // 3. users: add pin_hash
        if (!hasColumn(db, 'users', 'pin_hash')) {
          db.run(`ALTER TABLE users ADD COLUMN pin_hash TEXT DEFAULT NULL`);
        }

        // 4. order_items: add consumed fields
        if (!hasColumn(db, 'order_items', 'consumed_quantity')) {
          db.run(`ALTER TABLE order_items ADD COLUMN consumed_quantity REAL DEFAULT 0`);
        }
        if (!hasColumn(db, 'order_items', 'consumed_at')) {
          db.run(`ALTER TABLE order_items ADD COLUMN consumed_at TEXT DEFAULT NULL`);
        }
        if (!hasColumn(db, 'order_items', 'consumption_movement_id')) {
          db.run(`ALTER TABLE order_items ADD COLUMN consumption_movement_id INTEGER DEFAULT NULL`);
        }

        // 5. stock_movements: add reversal / linkage fields
        if (!hasColumn(db, 'stock_movements', 'is_reversal')) {
          db.run(`ALTER TABLE stock_movements ADD COLUMN is_reversal INTEGER NOT NULL DEFAULT 0`);
        }
        if (!hasColumn(db, 'stock_movements', 'related_movement_id')) {
          db.run(`ALTER TABLE stock_movements ADD COLUMN related_movement_id INTEGER DEFAULT NULL`);
        }
        if (!hasColumn(db, 'stock_movements', 'reversal_group_id')) {
          db.run(`ALTER TABLE stock_movements ADD COLUMN reversal_group_id TEXT DEFAULT NULL`);
        }
        if (!hasColumn(db, 'stock_movements', 'order_item_id')) {
          db.run(`ALTER TABLE stock_movements ADD COLUMN order_item_id INTEGER DEFAULT NULL`);
        }
        if (!hasColumn(db, 'stock_movements', 'bill_item_id')) {
          db.run(`ALTER TABLE stock_movements ADD COLUMN bill_item_id INTEGER DEFAULT NULL`);
        }

        // 6. bill_items table
        db.run(`
          CREATE TABLE IF NOT EXISTS bill_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            bill_id INTEGER NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
            order_item_id INTEGER NOT NULL REFERENCES order_items(id) ON DELETE SET NULL,
            menu_item_id INTEGER DEFAULT NULL REFERENCES menu_items(id) ON DELETE SET NULL,
            inventory_item_id INTEGER DEFAULT NULL REFERENCES inventory_items(id) ON DELETE SET NULL,
            item_name_snapshot TEXT NOT NULL,
            quantity INTEGER NOT NULL DEFAULT 1,
            unit_price REAL NOT NULL DEFAULT 0,
            discount REAL NOT NULL DEFAULT 0,
            tax REAL NOT NULL DEFAULT 0,
            line_total REAL NOT NULL DEFAULT 0,
            peg_size_ml INTEGER DEFAULT NULL,
            bottle_size_ml INTEGER DEFAULT NULL,
            consumed_quantity REAL DEFAULT 0,
            consumed_at TEXT DEFAULT NULL,
            consumption_movement_id INTEGER DEFAULT NULL
          )
        `);
        db.run(`CREATE INDEX IF NOT EXISTS idx_bill_items_bill ON bill_items(bill_id)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_bill_items_order_item ON bill_items(order_item_id)`);

        // Backfill bill_items from existing bills + order_items
        const billItemsInsert = db.prepare(`
          INSERT INTO bill_items (
            bill_id, order_item_id, menu_item_id, inventory_item_id,
            item_name_snapshot, quantity, unit_price, discount, tax, line_total,
            peg_size_ml, bottle_size_ml
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        const billItemMovements = db.prepare(`
          SELECT id, ROUND(quantity, 6) as quantity, created_at
          FROM stock_movements
          WHERE reference_type = 'bill' AND reference_id = ? AND inventory_item_id = ?
          ORDER BY created_at
          LIMIT 1
        `);

        const billsForItems = db.prepare(`
          SELECT b.id as bill_id, oi.id as order_item_id, oi.menu_item_id, oi.item_name,
                 oi.quantity, oi.unit_price,
                 mi.inventory_item_id, mi.peg_size_ml,
                 inv.bottle_size_ml
          FROM bills b
          JOIN orders o ON b.order_id = o.id
          JOIN order_items oi ON oi.order_id = o.id
          LEFT JOIN menu_items mi ON mi.id = oi.menu_item_id
          LEFT JOIN inventory_items inv ON inv.id = mi.inventory_item_id
          ORDER BY b.id, oi.id
        `);

        while (billsForItems.step()) {
          const r = billsForItems.getAsObject();
          const lineTotal = r.quantity * r.unit_price;
          billItemsInsert.run([
            r.bill_id, r.order_item_id, r.menu_item_id, r.inventory_item_id,
            r.item_name, r.quantity, r.unit_price, 0, 0, lineTotal,
            r.peg_size_ml, r.bottle_size_ml
          ]);

          const billItemId = db.exec('SELECT last_insert_rowid() as id')[0].values[0][0];

          // Try to link a stock movement
          if (r.inventory_item_id) {
            billItemMovements.bind([r.bill_id, r.inventory_item_id]);
            if (billItemMovements.step()) {
              const sm = billItemMovements.getAsObject();
              db.run(`
                UPDATE bill_items
                SET consumed_quantity = ?, consumed_at = ?, consumption_movement_id = ?
                WHERE id = ?
              `, [sm.quantity, sm.created_at, sm.id, billItemId]);

              // Also update order_items consumed fields
              db.run(`
                UPDATE order_items
                SET consumed_quantity = ?, consumed_at = ?, consumption_movement_id = ?
                WHERE id = ?
              `, [sm.quantity, sm.created_at, sm.id, r.order_item_id]);

              // Link the stock movement to bill_item and order_item
              db.run(`
                UPDATE stock_movements
                SET bill_item_id = ?, order_item_id = ?
                WHERE id = ?
              `, [billItemId, r.order_item_id, sm.id]);
            }
            billItemMovements.reset();
          }
        }
        billItemsInsert.free();
        billItemMovements.free();
        billsForItems.free();

        // 7. payments table
        db.run(`
          CREATE TABLE IF NOT EXISTS payments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            bill_id INTEGER NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
            order_id INTEGER DEFAULT NULL REFERENCES orders(id) ON DELETE SET NULL,
            amount REAL NOT NULL DEFAULT 0,
            method TEXT NOT NULL DEFAULT 'cash',
            reference TEXT DEFAULT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            completed_at TEXT DEFAULT NULL,
            collected_by INTEGER DEFAULT NULL REFERENCES users(id) ON DELETE SET NULL
          )
        `);
        db.run(`CREATE INDEX IF NOT EXISTS idx_payments_bill ON payments(bill_id)`);

        // Backfill completed payments for A. paid_at + order paid
        db.run(`
          INSERT INTO payments (bill_id, order_id, amount, method, reference, status, created_at, completed_at, collected_by)
          SELECT b.id, b.order_id, b.grand_total, b.payment_method,
            CASE WHEN b.payment_method = 'khata' THEN b.khata_customer_name ELSE NULL END,
            'completed', COALESCE(b.paid_at, datetime('now','localtime')), b.paid_at, b.collected_by
          FROM bills b
          JOIN orders o ON b.order_id = o.id
          WHERE b.paid_at IS NOT NULL AND o.status = 'paid'
        `);

        // 8. legacy_payment_reviews table
        db.run(`
          CREATE TABLE IF NOT EXISTS legacy_payment_reviews (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            bill_id INTEGER NOT NULL,
            order_id INTEGER DEFAULT NULL,
            review_status TEXT NOT NULL DEFAULT 'review_required',
            reason TEXT NOT NULL,
            original_paid_at TEXT,
            original_order_status TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
          )
        `);

        // Backfill for B. paid_at but order not paid
        db.run(`
          INSERT INTO legacy_payment_reviews (bill_id, order_id, review_status, reason, original_paid_at, original_order_status)
          SELECT b.id, b.order_id, 'review_required', 'paid_at set but order.status is not paid', b.paid_at, o.status
          FROM bills b
          JOIN orders o ON b.order_id = o.id
          WHERE b.paid_at IS NOT NULL AND o.status != 'paid'
        `);

        // 9. legacy_anomalies table
        db.run(`
          CREATE TABLE IF NOT EXISTS legacy_anomalies (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            anomaly_type TEXT NOT NULL,
            record_type TEXT NOT NULL,
            record_id INTEGER NOT NULL,
            original_values_json TEXT DEFAULT NULL,
            migration_treatment TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'informational'
          )
        `);

        // A. 5 negative counter_stock
        const negStock = db.prepare(`
          SELECT id, current_stock, store_stock, counter_stock
          FROM inventory_items
          WHERE counter_stock < 0
        `);
        while (negStock.step()) {
          const r = negStock.getAsObject();
          db.run(`
            INSERT INTO legacy_anomalies (anomaly_type, record_type, record_id, original_values_json, migration_treatment, status)
            VALUES (?, ?, ?, ?, ?, ?)
          `, [
            'negative_counter_stock',
            'inventory_items',
            r.id,
            safeJson({ current_stock: r.current_stock, store_stock: r.store_stock, counter_stock: r.counter_stock }),
            'PRESERVE existing values. V2 StockService will prevent NEW negative balances. Historical values remain for audit.',
            'preserved'
          ]);
        }
        negStock.free();

        // B. 1 current_stock mismatch
        const mismatch = db.prepare(`
          SELECT id, current_stock, store_stock, counter_stock
          FROM inventory_items
          WHERE current_stock != (store_stock + counter_stock)
          LIMIT 1
        `);
        if (mismatch.step()) {
          const r = mismatch.getAsObject();
          db.run(`
            INSERT INTO legacy_anomalies (anomaly_type, record_type, record_id, original_values_json, migration_treatment, status)
            VALUES (?, ?, ?, ?, ?, ?)
          `, [
            'current_stock_mismatch',
            'inventory_items',
            r.id,
            safeJson({ current_stock: r.current_stock, store_stock: r.store_stock, counter_stock: r.counter_stock }),
            'PRESERVE current_stock as legacy. Use store_stock + counter_stock as V2 logical stock.',
            'informational'
          ]);
        }
        mismatch.free();

        // C. 2 orphan bill stock movements
        const orphanMoves = db.prepare(`
          SELECT sm.id, sm.inventory_item_id, sm.quantity, sm.created_at
          FROM stock_movements sm
          LEFT JOIN bills b ON sm.reference_id = b.id
          WHERE sm.reference_type = 'bill' AND b.id IS NULL
        `);
        while (orphanMoves.step()) {
          const m = orphanMoves.getAsObject();
          db.run(`
            INSERT INTO legacy_anomalies (anomaly_type, record_type, record_id, original_values_json, migration_treatment, status)
            VALUES (?, ?, ?, ?, ?, ?)
          `, [
            'orphan_bill_stock_movement',
            'stock_movements',
            m.id,
            safeJson({ inventory_item_id: m.inventory_item_id, quantity: m.quantity, created_at: m.created_at }),
            'PRESERVE movement. Manual review required: original bill no longer exists.',
            'review_required'
          ]);
        }
        orphanMoves.free();


      } catch (e) {
        throw e;
      }
    }
  }
];

module.exports = { MIGRATIONS };
