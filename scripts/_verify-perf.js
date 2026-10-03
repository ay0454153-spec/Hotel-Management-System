// Verify Phase 1-4 performance changes against the live client DB.
// Usage: node scripts/_verify-perf.js
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

(async () => {
  const dbPath = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db');
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(dbPath));
  const all = (sql) => (db.exec(sql)[0] || { values: [] }).values;

  console.log('DB:', dbPath);
  console.log('schema_version:', all('SELECT MAX(version) FROM schema_version')[0]?.[0]);

  const idx = all("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='stock_movements'").map(r => r[0]);
  console.log('stock_movements indexes:', idx.length ? idx.join(', ') : 'NONE');
  for (const want of ['idx_stock_mov_item', 'idx_stock_mov_related', 'idx_stock_mov_reversal']) {
    console.log(`  ${want}: ${idx.includes(want) ? 'PASS' : 'FAIL'}`);
  }

  // Exercise the refactored excise helpers on the real DB.
  const svc = require('../services/excise/ExciseReportService');
  let t0 = Date.now();
  const pools1 = svc.getStockPools(db);
  const fullMs = Date.now() - t0;
  t0 = Date.now();
  const pools2 = svc.getStockPools(db);
  const cachedMs = Date.now() - t0;
  console.log(`getStockPools: first=${fullMs}ms cached=${cachedMs}ms items=${pools1.length}`);
  console.log(`  cache hit identical: ${JSON.stringify(pools1) === JSON.stringify(pools2) ? 'PASS' : 'FAIL'}`);

  svc.invalidateStockPools();
  const firstLiquor = all('SELECT id FROM inventory_items WHERE is_liquor=1 LIMIT 1')[0]?.[0];
  if (firstLiquor) {
    t0 = Date.now();
    const corr = svc.openingPourCorrection(db, firstLiquor);
    console.log(`openingPourCorrection(item ${firstLiquor}): ${Date.now() - t0}ms ->`, JSON.stringify(corr));
  }
  db.close();
  console.log('DONE');
})();
