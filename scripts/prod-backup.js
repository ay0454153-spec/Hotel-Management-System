// scripts/prod-backup.js — verified production DB backup before menu re-apply.
// Uses the existing backupDbFile mechanism + a sql.js open/integrity check.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { backupDbFile } = require('./menu-price-import');

const DB_PATH = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'samindra.db');
const BACKUP_DIR = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'backups');

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  const srcSize = fs.statSync(DB_PATH).size;
  const backupPath = backupDbFile(fs, path, DB_PATH, BACKUP_DIR);

  // Verify: exists, non-trivial size, opens in sql.js, passes integrity_check.
  const stat = fs.statSync(backupPath);
  const db = new SQL.Database(fs.readFileSync(backupPath));
  const integ = db.exec('PRAGMA integrity_check');
  const counts = {};
  for (const t of ['categories', 'menu_items', 'inventory_items', 'stock_movements', 'purchases', 'orders', 'bills', 'order_items', 'customers']) {
    try { counts[t] = db.exec(`SELECT COUNT(*) c FROM ${t}`)[0].values[0][0]; } catch (e) { counts[t] = 'n/a'; }
  }
  db.close();

  console.log('BACKUP_PATH=' + backupPath);
  console.log('BACKUP_SIZE=' + stat.size + ' (source ' + srcSize + ')');
  console.log('INTEGRITY=' + JSON.stringify(integ.length ? integ[0].values[0][0] : 'no-rows'));
  console.log('PRE_IMPORT_COUNTS=' + JSON.stringify(counts));
})().catch(e => { console.error('ERR', e); process.exit(1); });
