// scripts/_sarovar_apply_v105.js
// Applies migration v105 to a COPY of the Sarovar client DB and re-audits.
// Never touches the original backup.

const fs = require('fs');
const path = require('path');
const os = require('os');
const Module = require('module');

const SRC = 'C:/Users/sachR/Downloads/hotelbardost-backup_16-11.db';
const DST = path.join(os.tmpdir(), 'sarovar-v105-check.db');

// db.js requires electron — stub it like the vitest harness does.
const originalRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'electron') {
    return {
      app: { getPath: () => os.tmpdir(), isPackaged: false },
      ipcMain: { handle: () => {} },
      BrowserWindow: class {},
      dialog: {},
    };
  }
  return originalRequire.apply(this, arguments);
};

const initSqlJs = require('sql.js');
const { runMigrations } = require('../database/db');

(async () => {
  fs.copyFileSync(SRC, DST);
  const SQL = await initSqlJs({ locateFile: f => path.join(path.dirname(require.resolve('sql.js')), f) });
  const db = new SQL.Database(fs.readFileSync(DST));

  const before = db.exec('SELECT MAX(version) v FROM schema_version')[0].values[0][0];
  console.log('schema_version before:', before);
  runMigrations(db);
  const after = db.exec('SELECT MAX(version) v FROM schema_version')[0].values[0][0];
  console.log('schema_version after:', after);

  const q = (sql) => {
    try {
      const r = db.exec(sql);
      return r.length ? r[0].values : [];
    } catch (e) { return [['ERR: ' + e.message]]; }
  };

  console.log('\n--- POST-FIX AUDIT ---');
  console.log('payments NULL period_id:', q('SELECT COUNT(*) FROM payments WHERE period_id IS NULL'));
  console.log('sales_returns NULL period_id:', q('SELECT COUNT(*) FROM sales_returns WHERE period_id IS NULL'));
  console.log('movements dangling bill_item_id:', q('SELECT COUNT(*) FROM stock_movements WHERE bill_item_id IS NOT NULL AND bill_item_id NOT IN (SELECT id FROM bill_items)'));
  console.log('movements dangling order_item_id:', q('SELECT COUNT(*) FROM stock_movements WHERE order_item_id IS NOT NULL AND order_item_id NOT IN (SELECT id FROM order_items)'));
  console.log('phantom blank-0 bill_items:', q("SELECT COUNT(*) FROM bill_items WHERE menu_item_id IS NULL AND inventory_item_id IS NULL AND COALESCE(line_total,0)=0 AND (item_name_snapshot IS NULL OR TRIM(item_name_snapshot)='')"));
  console.log('bill_items total:', q('SELECT COUNT(*) FROM bill_items'));
  console.log('payments total:', q('SELECT COUNT(*) FROM payments'));
  console.log('period_id distribution:', q('SELECT period_id, COUNT(*) FROM payments GROUP BY period_id'));
  console.log('reporting_periods:', q('SELECT period_id, started_at, ended_at, state FROM reporting_periods ORDER BY period_id'));
  console.log('stock math (mismatches):', q(`SELECT COUNT(*) FROM inventory_items i WHERE ABS(i.current_stock - COALESCE((SELECT SUM(CASE WHEN sm.movement_type='in' THEN sm.quantity ELSE -sm.quantity END) FROM stock_movements sm WHERE sm.inventory_item_id=i.id AND COALESCE(sm.is_reversal,0)=0),0)) > 0.0001`));

  fs.writeFileSync(DST, Buffer.from(db.export()));
  db.close();
  console.log('\nfixed DB written to', DST);
})().catch(e => { console.error(e); process.exit(1); });
