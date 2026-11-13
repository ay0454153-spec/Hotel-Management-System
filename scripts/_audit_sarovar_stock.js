const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const SRC = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
const TMP = path.join(process.env.TEMP, 'sarovar_audit_' + Date.now() + '.db');
fs.copyFileSync(SRC, TMP);

initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(TMP));
  const q = (s) => { const r = db.exec(s); return r.length ? r[0].values : []; };
  const j = (x) => console.log(JSON.stringify(x));

  console.log('=== FILE ===');
  console.log('copied at', new Date().toISOString(), '| disk mtime', fs.statSync(SRC).mtime.toISOString(), '| size', fs.statSync(SRC).size);

  console.log('\n=== IDENTITY ===');
  j(q('SELECT MAX(version) FROM schema_version'));
  j(q("SELECT key,value FROM settings WHERE key IN ('restaurant_name','excise_district','hide_non_tp','pool_default_priority')"));

  console.log('\n=== LIQUOR CATALOG ===');
  j(q('SELECT COUNT(*) total, SUM(is_liquor) liquor FROM inventory_items'));
  j(q('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1'));

  console.log('\n=== NEGATIVE STOCK (liquor) ===');
  j(q(`SELECT COUNT(*) neg_counter FROM inventory_items WHERE is_liquor=1 AND counter_stock < -0.001`));
  j(q(`SELECT COUNT(*) neg_store FROM inventory_items WHERE is_liquor=1 AND store_stock < -0.001`));
  j(q(`SELECT COUNT(*) neg_current FROM inventory_items WHERE is_liquor=1 AND current_stock < -0.001`));
  const neg = q(`SELECT id, name, bottle_size_ml, ROUND(store_stock,2) store, ROUND(counter_stock,2) counter, ROUND(current_stock,2) cur FROM inventory_items WHERE is_liquor=1 AND (store_stock < -0.001 OR counter_stock < -0.001 OR current_stock < -0.001) ORDER BY counter_stock LIMIT 60`);
  console.log('negative rows:', neg.length);
  neg.forEach(r => console.log('  ', r.join(' | ')));

  console.log('\n=== STOCK MIRROR CHECK (cur != store+counter) ===');
  j(q(`SELECT COUNT(*) FROM inventory_items WHERE ABS(current_stock - (store_stock + counter_stock)) > 0.001`));

  console.log('\n=== NON-LIQUOR NEGATIVES ===');
  j(q(`SELECT COUNT(*) FROM inventory_items WHERE is_liquor=0 AND (store_stock < -0.001 OR current_stock < -0.001)`));

  console.log('\n=== ZERO-STOCK LIQUOR ===');
  j(q(`SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1 AND ABS(current_stock) < 0.001`));
  j(q(`SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1 AND current_stock > 0.001`));

  console.log('\n=== STOCK SUM ===');
  j(q(`SELECT ROUND(SUM(store_stock),1) store, ROUND(SUM(counter_stock),1) counter, ROUND(SUM(current_stock),1) cur FROM inventory_items WHERE is_liquor=1`));

  console.log('\n=== RECENT MOVEMENTS (last 15) ===');
  q(`SELECT sm.created_at, i.name, sm.movement_type, sm.quantity, sm.reason FROM stock_movements sm JOIN inventory_items i ON i.id=sm.inventory_item_id ORDER BY sm.id DESC LIMIT 15`).forEach(r => console.log('  ', r.join(' | ')));

  console.log('\n=== MOVEMENT COUNTS BY TYPE/REASON (liquor, last 30d) ===');
  q(`SELECT sm.movement_type, COALESCE(sm.reason,'') r, COUNT(*) c, ROUND(SUM(sm.quantity),2) qty FROM stock_movements sm JOIN inventory_items i ON i.id=sm.inventory_item_id WHERE i.is_liquor=1 AND sm.created_at >= date('now','-30 days') GROUP BY 1,2 ORDER BY c DESC LIMIT 25`).forEach(r => console.log('  ', r.join(' | ')));

  console.log('\n=== PURCHASES ===');
  j(q('SELECT COUNT(*), SUM(status=\'draft\'), SUM(status=\'confirmed\'), SUM(status=\'paid\'), SUM(status=\'cancelled\') FROM purchases'));
  q(`SELECT id, invoice_number, COALESCE(tp_number,''), status, invoice_date, total FROM purchases ORDER BY id DESC LIMIT 8`).forEach(r => console.log('  ', r.join(' | ')));

  console.log('\n=== ALL-TIME MOVEMENT RANGE ===');
  j(q('SELECT COUNT(*), MIN(created_at), MAX(created_at) FROM stock_movements'));
  q(`SELECT sm.movement_type, COALESCE(sm.reason,'') r, COUNT(*) c FROM stock_movements sm JOIN inventory_items i ON i.id=sm.inventory_item_id WHERE i.is_liquor=1 GROUP BY 1,2 ORDER BY c DESC LIMIT 20`).forEach(r => console.log('  ', r.join(' | ')));

  console.log('\n=== BILL ACTIVITY ===');
  j(q('SELECT COUNT(*), MIN(paid_at), MAX(paid_at) FROM bills WHERE is_voided=0'));
  j(q('SELECT COUNT(*) FROM bills WHERE is_voided=0 AND date(paid_at) >= date(\'now\',\'-7 days\')'));

  db.close();
  fs.unlinkSync(TMP);
});
