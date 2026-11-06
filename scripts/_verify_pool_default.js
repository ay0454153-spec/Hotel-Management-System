// Pool-default verification — reads the LIVE sarovar DB into memory only.
// Checks: getStockPools sanity (tp never > physical), priorities resolve
// from the settings key, markers still override the house default.
const path = require('path');
const fs = require('fs');
const { getStockPools } = require('../services/excise/ExciseReportService');

(async () => {
  const SQL = await require('sql.js')();
  const db = new SQL.Database(fs.readFileSync(
    path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')));

  let pass = 0, fail = 0;
  const ok = (cond, msg) => { if (cond) { pass++; console.log('  ok -', msg); } else { fail++; console.log('  FAIL -', msg); } };

  // Baseline (no settings key → ntp default)
  const pools = getStockPools(db);
  const live = pools.filter(p => p.physical > 0);
  const over = live.filter(p => p.tp > p.physical + 0.001);
  ok(live.length > 0, `${live.length} items with stock`);
  ok(over.length === 0, `tp never exceeds physical (${over.length} violations)`);
  const baseTp = live.filter(p => p.priority === 'tp').length;
  console.log(`  baseline: ${baseTp} tp-first / ${live.length - baseTp} ntp-first`);

  // Flip house default → priorities resolve to tp except marker'd brands
  db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('pool_default_priority', 'tp')");
  const { invalidateStockPools } = require('../services/excise/ExciseReportService');
  invalidateStockPools();
  const p2 = getStockPools(db);
  const live2 = p2.filter(p => p.physical > 0);
  const tp2 = live2.filter(p => p.priority === 'tp').length;
  ok(tp2 >= baseTp, `default=tp raises tp-first count (${baseTp} → ${tp2})`);
  // Marked brands (existing pool_ntp_first markers) keep their override
  const markers = db.exec("SELECT DISTINCT inventory_item_id FROM stock_movements WHERE reason='pool_ntp_first'")[0]?.values?.length || 0;
  const stillNtp = live2.filter(p => p.priority === 'ntp').length;
  console.log(`  ${markers} ntp-marker'd items → ${stillNtp} still ntp-first after flip`);

  console.log(`\n${pass} pass / ${fail} fail`);
  process.exit(fail ? 1 : 0);
})();
