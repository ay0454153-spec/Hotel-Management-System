// scripts/_audit_invariants.js — quantify failing invariants on the prod copy
const { loadProdCopy, all, one } = require('../tests/db-helpers');
const path = require('path');
const DB = process.env.PROD_COPY_DB || path.join(process.env.TEMP, 'hotelbardost-p0-audit', 'samindra-prod-copy.db');
(async () => {
  const db = await loadProdCopy(DB);
  const neg = all(db, 'SELECT id, name, counter_stock, store_stock FROM inventory_items WHERE counter_stock < 0');
  console.log(`counter_stock < 0: ${neg.length}`);
  neg.slice(0, 10).forEach(r => console.log(`  #${r.id} ${r.name} counter=${r.counter_stock} store=${r.store_stock}`));
  const dup = all(db, `SELECT order_id, COUNT(*) c FROM order_items oi
    JOIN orders o ON o.id=oi.order_id WHERE o.status='billed' GROUP BY order_id HAVING c<0`);
  const overpay = all(db, `SELECT b.id FROM bills b WHERE b.paid_amount > b.total + 0.01`);
  console.log(`paid twice / overpaid bills: ${overpay.length}`);
  const anomaly = all(db, `SELECT o.id FROM orders o JOIN bills b ON b.order_id=o.id
    WHERE b.paid_at IS NOT NULL AND o.status NOT IN ('paid','billed','closed')`);
  console.log(`paid_at but order not paid: ${anomaly.length}`);
  const inv21 = all(db, `SELECT ii.id, ii.name, ii.counter_stock,
    COALESCE((SELECT SUM(oi.qty * COALESCE(mi.peg_ml,0)) FROM order_items oi
      JOIN menu_items mi ON mi.id=oi.menu_item_id
      JOIN orders o ON o.id=oi.order_id
      WHERE mi.inventory_item_id=ii.id AND o.status IN ('billed','paid','closed')),0) AS ded
    FROM inventory_items ii WHERE ii.is_liquor=1
    GROUP BY ii.id HAVING ii.counter_stock < ded - 0.001`);
  console.log(`counter < deducted (INV-21): ${inv21.length}`);
  inv21.slice(0, 8).forEach(r => console.log(`  #${r.id} ${r.name} counter=${r.counter_stock} deducted=${r.ded}`));
})().catch(e => console.log('ERR ' + e.message));
