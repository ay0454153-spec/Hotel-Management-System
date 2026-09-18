const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadProdCopy, one, all } = require('../tests/db-helpers');

const BACKUP_PATH = path.resolve(__dirname, 'backups', 'samindra-pre-phase1.db');

async function main() {
  const db = await loadProdCopy(BACKUP_PATH);
  const stats = fs.statSync(BACKUP_PATH);
  const hash = crypto.createHash('sha256').update(fs.readFileSync(BACKUP_PATH)).digest('hex');

  const schemaVersion = one(db, 'SELECT MAX(version) as v FROM schema_version').v;

  const tables = [
    'schema_version', 'users', 'categories', 'menu_items', 'tables', 'orders', 'order_items',
    'bills', 'kot_tickets', 'kot_items', 'bar_orders', 'bar_order_items',
    'inventory_items', 'stock_movements', 'suppliers', 'purchases', 'purchase_items',
    'settings', 'shifts'
  ];

  const rowCounts = {};
  for (const t of tables) {
    rowCounts[t] = one(db, `SELECT COUNT(*) as c FROM "${t}"`).c;
  }

  const report = {
    source: 'verified pre-phase-1 backup',
    backupPath: BACKUP_PATH,
    size: stats.size,
    modified: stats.mtime,
    sha256: hash,
    schemaVersion,
    rowCounts,
    integrityCheck: one(db, 'PRAGMA integrity_check').integrity_check
  };

  const out = path.join(__dirname, 'backup-verification.json');
  fs.writeFileSync(out, JSON.stringify(report, null, 2));
  console.log('Backup verified:', out);
  console.log('schema_version:', schemaVersion);
  console.log('integrity_check:', report.integrityCheck);
}

main().catch(err => { console.error(err); process.exit(1); });
