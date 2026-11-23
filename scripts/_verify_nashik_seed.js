// Read-only: does the old Nashik catalog seed (schema v26) survive the full
// migration chain to the current version? Runs the REAL runMigrations on a
// sql.js load of the file — the file itself is not written back.
const path = require('path');
const { loadProdCopy } = require('../tests/db-helpers');
const { runMigrations } = require('../database/db');

(async () => {
  const seedPath = path.join(__dirname, '..', 'resources', 'seed', 'samindra.old-nashik-seed.db');
  const db = await loadProdCopy(seedPath);

  const before = db.exec('SELECT MAX(version) v FROM schema_version')[0].values[0][0];
  console.log('schema_version before:', before);

  try {
    runMigrations(db);
  } catch (e) {
    console.log('MIGRATION FAILED:', e.message);
    process.exit(1);
  }

  const after = db.exec('SELECT MAX(version) v FROM schema_version')[0].values[0][0];
  const counts = db.exec('SELECT (SELECT COUNT(*) FROM menu_items) m,(SELECT COUNT(*) FROM inventory_items) i,(SELECT COUNT(*) FROM users) u,(SELECT COUNT(*) FROM bills) b')[0].values[0];
  const integ = db.exec('PRAGMA integrity_check')[0].values[0][0];
  const fk = db.exec('PRAGMA foreign_key_check')[0]?.values?.length ?? 0;
  console.log('schema_version after:', after);
  console.log('menu/inv/users/bills:', JSON.stringify(counts));
  console.log('integrity_check:', integ, '| fk_violations:', fk);
  console.log(after === before ? 'NO MIGRATIONS APPLIED' : 'MIGRATIONS APPLIED CLEAN');
  db.close();
})();
