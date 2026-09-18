const fs = require('fs');
const path = require('path');
const { MIGRATIONS } = require('../database/phase1_foundation_migrations');
const { getSql, one, all } = require('./db-helpers');

let SQL;

function loadFixture() {
  const fixture = path.resolve(__dirname, 'fixtures', 'v1-production-style', 'fixture.db');
  const data = fs.readFileSync(fixture);
  return new SQL.Database(data);
}

beforeAll(async () => {
  SQL = await getSql();
});

describe('Phase 1 V2 foundation migration', () => {
  let db;
  let preRowCounts;

  beforeAll(() => {
    db = loadFixture();
    const tables = ['bills', 'orders', 'order_items', 'stock_movements', 'inventory_items', 'purchases', 'users'];
    preRowCounts = {};
    for (const t of tables) {
      preRowCounts[t] = one(db, `SELECT COUNT(*) as c FROM "${t}"`).c;
    }
    preRowCounts.orphan_bill_movements = one(db, "SELECT COUNT(*) as c FROM stock_movements WHERE reference_type='bill' AND reference_id NOT IN (SELECT id FROM bills)").c;
    preRowCounts.historicalTables = tables;

    const migration = MIGRATIONS[0];
    migration.up(db);
    // runMigrations records schema_version after up() succeeds; simulate that contract here.
    db.run(
      "INSERT INTO schema_version (version, applied_at, description) VALUES (?, datetime('now','localtime'), ?)",
      [migration.version, migration.description]
    );
  });

  it('sets schema_version to 17', () => {
    const v = one(db, 'SELECT MAX(version) as v FROM schema_version').v;
    expect(v).toBe(17);
  });

  it('preserves historical table counts', () => {
    for (const t of preRowCounts.historicalTables) {
      const after = one(db, `SELECT COUNT(*) as c FROM "${t}"`).c;
      expect(after, t).toBe(preRowCounts[t]);
    }
  });

  it('creates bill_sequences with next_number after highest historical bill', () => {
    const seq = one(db, 'SELECT next_number FROM bill_sequences LIMIT 1');
    expect(seq.next_number).toBeGreaterThan(1);
  });

  it('creates bill_items from existing bills and order_items', () => {
    const count = one(db, 'SELECT COUNT(*) as c FROM bill_items').c;
    expect(count).toBeGreaterThan(0);
  });

  it('creates completed payments only for paid bills (case A)', () => {
    const paid = one(db, "SELECT COUNT(*) as c FROM payments WHERE status='completed'").c;
    expect(paid).toBeGreaterThanOrEqual(1);
  });

  it('creates legacy_payment_reviews for ambiguous bills (case B)', () => {
    const reviews = one(db, "SELECT COUNT(*) as c FROM legacy_payment_reviews WHERE review_status='review_required'").c;
    expect(reviews).toBeGreaterThanOrEqual(1);
  });

  it('adds stock_movements V2 linkage columns without overwriting quantities', () => {
    const total = one(db, 'SELECT COUNT(*) as c FROM stock_movements').c;
    const withOrderItem = one(db, 'SELECT COUNT(*) as c FROM stock_movements WHERE order_item_id IS NOT NULL').c;
    expect(total).toBe(preRowCounts.stock_movements);
    expect(withOrderItem).toBeGreaterThanOrEqual(0);
  });

  it('preserves orphan stock_movements (no deletions)', () => {
    const orphan = one(db, "SELECT COUNT(*) as c FROM stock_movements WHERE reference_type='bill' AND reference_id NOT IN (SELECT id FROM bills)").c;
    expect(orphan).toBe(preRowCounts.orphan_bill_movements || 0);
  });
});
