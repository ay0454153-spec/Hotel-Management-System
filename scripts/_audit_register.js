// READ-ONLY: day-register data consistency audit
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', process.argv[2] || 'hotel-deepali', 'samindra.db')

initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  const one = (s, p = []) => all(s, p)[0] || null
  const hasTable = t => !!one(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`, [t])
  const out = {}

  // 1. Catalogue health
  out.catalogue = hasTable('daily_register_items') ? {
    total: one(`SELECT COUNT(*) n FROM daily_register_items`).n,
    active: one(`SELECT COUNT(*) n FROM daily_register_items WHERE active=1`).n,
    orphans: one(`SELECT COUNT(*) n FROM daily_register_items r LEFT JOIN inventory_items i ON i.id=r.inventory_item_id WHERE i.id IS NULL`).n,
    duplicates: all(`SELECT inventory_item_id, COUNT(*) n FROM daily_register_items WHERE active=1 GROUP BY inventory_item_id HAVING n>1`),
  } : 'TABLE MISSING'

  // 2. Verifications — math + referential integrity
  if (hasTable('daily_stock_verifications')) {
    out.verifications = {
      rows: one(`SELECT COUNT(*) n FROM daily_stock_verifications`).n,
      by_status: all(`SELECT status, COUNT(*) n FROM daily_stock_verifications GROUP BY status`),
      by_date_recent: all(`SELECT business_date, COUNT(*) n, SUM(ABS(variance)>0.001) with_var FROM daily_stock_verifications GROUP BY business_date ORDER BY business_date DESC LIMIT 8`),
      math_bad: one(`SELECT COUNT(*) n FROM daily_stock_verifications WHERE ABS(variance - (physical_closing - system_closing)) > 0.002`).n,
      corrected_no_movement: one(`SELECT COUNT(*) n FROM daily_stock_verifications v WHERE v.status='corrected' AND (v.correction_movement_id IS NULL OR NOT EXISTS (SELECT 1 FROM stock_movements sm WHERE sm.id=v.correction_movement_id))`).n,
      movement_no_correction: one(`SELECT COUNT(*) n FROM stock_movements sm WHERE sm.reference_type='daily_register' AND sm.movement_type='adjustment' AND NOT EXISTS (SELECT 1 FROM daily_stock_verifications v WHERE v.correction_movement_id=sm.id)`).n,
      dup_idem: all(`SELECT idempotency_key, COUNT(*) n FROM daily_stock_verifications WHERE idempotency_key IS NOT NULL GROUP BY idempotency_key HAVING n>1`),
      non_catalogue: one(`SELECT COUNT(*) n FROM daily_stock_verifications v WHERE NOT EXISTS (SELECT 1 FROM daily_register_items r WHERE r.inventory_item_id=v.inventory_item_id AND r.active=1)`).n,
    }
  } else out.verifications = 'TABLE MISSING'

  // 3. Day lifecycle
  if (hasTable('daily_register_reports')) {
    out.reports = {
      rows: all(`SELECT business_date, status, dataset_hash IS NOT NULL AS has_hash, verified_at, closed_at FROM daily_register_reports ORDER BY business_date DESC LIMIT 10`),
      closed_with_later_movements: all(`
        SELECT r.business_date, COUNT(*) n FROM daily_register_reports r
        JOIN stock_movements sm ON date(sm.created_at) = r.business_date
        JOIN daily_register_items ri ON ri.inventory_item_id = sm.inventory_item_id AND ri.active=1
        WHERE r.status='closed' AND sm.created_at > r.closed_at
        GROUP BY r.business_date`),
      verified_stale_hash: 'n/a — hash recomputed at verify time',
    }
  } else out.reports = 'TABLE MISSING'

  // 4. Movement attribution on register catalogue items
  out.movements = {
    kinds_last_14d: all(`SELECT movement_type, COUNT(*) n, SUM(quantity) q FROM stock_movements
      WHERE inventory_item_id IN (SELECT inventory_item_id FROM daily_register_items WHERE active=1)
        AND date(created_at) >= date('now','-14 days') GROUP BY movement_type ORDER BY n DESC`),
    sales_no_bill_link: one(`SELECT COUNT(*) n, SUM(quantity) q FROM stock_movements
      WHERE movement_type='out' AND bill_item_id IS NULL AND reason LIKE 'sale%'
        AND inventory_item_id IN (SELECT inventory_item_id FROM daily_register_items WHERE active=1)`),
    negative_pool_movements: 'checked via report rows, not raw query',
  }

  // 5. Stock sanity — counter+store == current
  out.stock_consistency = {
    bucket_mismatch: all(`SELECT i.id, i.name, i.current_stock, i.counter_stock, i.store_stock
      FROM inventory_items i JOIN daily_register_items r ON r.inventory_item_id=i.id AND r.active=1
      WHERE ABS(COALESCE(i.current_stock,0) - (COALESCE(i.counter_stock,0)+COALESCE(i.store_stock,0))) > 0.001 LIMIT 20`),
    negative_stock: all(`SELECT i.id, i.name, i.current_stock, i.counter_stock, i.store_stock
      FROM inventory_items i JOIN daily_register_items r ON r.inventory_item_id=i.id AND r.active=1
      WHERE COALESCE(i.current_stock,0)<-0.001 OR COALESCE(i.counter_stock,0)<-0.001 OR COALESCE(i.store_stock,0)<-0.001 LIMIT 20`),
    pending_physical_future: one(`SELECT COUNT(*) n FROM daily_stock_verifications WHERE business_date > date('now','localtime')`).n,
  }

  console.log(JSON.stringify(out, null, 1))
  db.close()
}).catch(e => { console.error('AUDIT FAIL:', e.message); process.exit(1) })
