const fs = require('fs');
const path = require('path');
const { MIGRATIONS } = require('../database/phase1_foundation_migrations');
const { getSql, one, all } = require('../tests/db-helpers');

const PRE = path.resolve(__dirname, 'backups', 'samindra-pre-phase1.db');
const POST = path.resolve(__dirname, 'backups', 'samindra-post-phase1.db');

async function main() {
  const SQL = await getSql();
  const db = new SQL.Database(fs.readFileSync(PRE));

  const before = one(db, 'SELECT MAX(version) as v FROM schema_version').v;

  // Apply migration
  MIGRATIONS[0].up(db);

  const after = one(db, 'SELECT MAX(version) as v FROM schema_version').v;

  const verification = {
    beforeSchemaVersion: before,
    afterSchemaVersion: after,
    integrity: one(db, 'PRAGMA integrity_check').integrity_check,
    rowCounts: {
      bills: one(db, 'SELECT COUNT(*) as c FROM bills').c,
      orders: one(db, 'SELECT COUNT(*) as c FROM orders').c,
      order_items: one(db, 'SELECT COUNT(*) as c FROM order_items').c,
      stock_movements: one(db, 'SELECT COUNT(*) as c FROM stock_movements').c,
      inventory_items: one(db, 'SELECT COUNT(*) as c FROM inventory_items').c,
      purchases: one(db, 'SELECT COUNT(*) as c FROM purchases').c,
      users: one(db, 'SELECT COUNT(*) as c FROM users').c,
      bill_items: one(db, 'SELECT COUNT(*) as c FROM bill_items').c,
      payments: one(db, 'SELECT COUNT(*) as c FROM payments').c,
      legacy_payment_reviews: one(db, 'SELECT COUNT(*) as c FROM legacy_payment_reviews').c,
      legacy_anomalies: one(db, 'SELECT COUNT(*) as c FROM legacy_anomalies').c,
      bill_sequences: one(db, 'SELECT COUNT(*) as c FROM bill_sequences').c
    }
  };

  const data = db.export();
  fs.writeFileSync(POST, Buffer.from(data));
  fs.writeFileSync(path.join(__dirname, 'post-migration-verification.json'), JSON.stringify(verification, null, 2));

  console.log('Migration applied to:', POST);
  console.log('Schema:', before, '->', after);
  console.log('Verification:', JSON.stringify(verification, null, 2));

  db.close();
}

main().catch(err => { console.error(err); process.exit(1); });
