const fs = require('fs');
const path = require('path');
const init = require('sql.js');

(async () => {
  const SQL = await init({ locateFile: f => path.join(path.dirname(require.resolve('sql.js')), f) });
  const db = new SQL.Database(fs.readFileSync('C:/Users/sachR/Downloads/hotelbardost-backup_16-11.db'));

  const tExists = (t) => {
    const s = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?");
    s.bind([t]); const ok = s.step(); s.free(); return ok;
  };
  const hasColumn = (t, c) => {
    const s = db.prepare(`PRAGMA table_info(${t})`);
    let f = false;
    while (s.step()) { if (s.getAsObject().name === c) f = true; }
    s.free(); return f;
  };
  const all = (sql, params = []) => {
    const s = db.prepare(sql); s.bind(params);
    const rows = []; while (s.step()) rows.push(s.getAsObject()); s.free(); return rows;
  };

  const steps = [
    ['payments period_id col', () => { if (!hasColumn('payments', 'period_id')) db.run('ALTER TABLE payments ADD COLUMN period_id INTEGER DEFAULT NULL'); }],
    ['sales_returns period_id col', () => { if (!hasColumn('sales_returns', 'period_id')) db.run('ALTER TABLE sales_returns ADD COLUMN period_id INTEGER DEFAULT NULL'); }],
    ['open period check', () => {
      const open = db.prepare("SELECT period_id FROM reporting_periods WHERE state='open' ORDER BY period_id DESC LIMIT 1");
      const hasOpen = open.step(); open.free();
      console.log('  hasOpen:', hasOpen);
      if (!hasOpen) {
        const f = db.prepare('SELECT MIN(paid_at) AS s FROM bills');
        let start = null; if (f.step()) start = f.getAsObject().s; f.free();
        if (start) { const ins = db.prepare("INSERT INTO reporting_periods (started_at, state, created_at) VALUES (?, 'open', datetime('now','localtime'))"); ins.run([start]); ins.free(); }
      }
    }],
    ['payments backfill window', () => db.run(`UPDATE payments SET period_id = (SELECT rp.period_id FROM reporting_periods rp WHERE rp.started_at <= payments.created_at AND (rp.ended_at IS NULL OR payments.created_at < rp.ended_at) ORDER BY rp.period_id DESC LIMIT 1) WHERE period_id IS NULL AND created_at IS NOT NULL`)],
    ['payments backfill open', () => db.run(`UPDATE payments SET period_id = (SELECT rp.period_id FROM reporting_periods rp WHERE rp.state='open' ORDER BY rp.period_id DESC LIMIT 1) WHERE period_id IS NULL`)],
    ['returns backfill window', () => db.run(`UPDATE sales_returns SET period_id = (SELECT rp.period_id FROM reporting_periods rp WHERE rp.started_at <= sales_returns.created_at AND (rp.ended_at IS NULL OR sales_returns.created_at < rp.ended_at) ORDER BY rp.period_id DESC LIMIT 1) WHERE period_id IS NULL AND created_at IS NOT NULL`)],
    ['returns backfill open', () => db.run(`UPDATE sales_returns SET period_id = (SELECT rp.period_id FROM reporting_periods rp WHERE rp.state='open' ORDER BY rp.period_id DESC LIMIT 1) WHERE period_id IS NULL`)],
    ['relink bill_item_id', () => {
      const dangling = all(`SELECT sm.id, sm.reference_id, sm.inventory_item_id FROM stock_movements sm WHERE sm.bill_item_id IS NOT NULL AND sm.bill_item_id NOT IN (SELECT id FROM bill_items) AND sm.reference_type='bill'`);
      console.log('  dangling:', dangling.length);
      const find = db.prepare(`SELECT id FROM bill_items WHERE bill_id = ? AND inventory_item_id IS ? AND id NOT IN (SELECT bill_item_id FROM stock_movements WHERE bill_item_id IS NOT NULL) ORDER BY id LIMIT 1`);
      const upd = db.prepare('UPDATE stock_movements SET bill_item_id = ? WHERE id = ?');
      for (const m of dangling) {
        find.bind([m.reference_id, m.inventory_item_id]);
        const bi = find.step() ? find.getAsObject() : null;
        find.free();
        upd.run([bi ? bi.id : null, m.id]);
      }
      upd.free();
    }],
    ['null dangling bill_item_id', () => db.run('UPDATE stock_movements SET bill_item_id = NULL WHERE bill_item_id IS NOT NULL AND bill_item_id NOT IN (SELECT id FROM bill_items)')],
    ['null dangling order_item_id', () => db.run('UPDATE stock_movements SET order_item_id = NULL WHERE order_item_id IS NOT NULL AND order_item_id NOT IN (SELECT id FROM order_items)')],
    ['phantom detach', () => db.run(`UPDATE stock_movements SET bill_item_id = NULL WHERE bill_item_id IN (SELECT id FROM bill_items WHERE menu_item_id IS NULL AND inventory_item_id IS NULL AND COALESCE(line_total,0)=0 AND (item_name_snapshot IS NULL OR TRIM(item_name_snapshot)=''))`)],
    ['phantom delete', () => db.run(`DELETE FROM bill_items WHERE menu_item_id IS NULL AND inventory_item_id IS NULL AND COALESCE(line_total,0)=0 AND (item_name_snapshot IS NULL OR TRIM(item_name_snapshot)='')`)],
  ];

  for (const [name, fn] of steps) {
    try { fn(); console.log('OK  ', name); }
    catch (e) { console.log('FAIL', name, '=>', e && e.message ? e.message : JSON.stringify(e)); break; }
  }
  db.close();
})();
