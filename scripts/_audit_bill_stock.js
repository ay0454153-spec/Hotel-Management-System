// Read-only audit: does every billed liquor line deduct stock?
// Replays last 14 days of bills → bill_items → stock_movements.
const fs = require('fs'), os = require('os'), path = require('path');
const initSqlJs = require('sql.js');
const D = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'sarovar', 'samindra.db');

initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(D));
  const q = s => { const r = db.exec(s); return r.length ? r[0].values : [] };
  const cols = db.exec('PRAGMA table_info(stock_movements)')[0].values.map(v => v[1]);
  console.log('stock_movements cols:', cols.join(', '));

  const hasBi = cols.includes('bill_item_id');
  // sale movements in last 14 days
  console.log('\n== sale movements last 14d ==');
  for (const v of q(`SELECT COUNT(*), DATE(created_at) FROM stock_movements
    WHERE movement_type='out' AND reason LIKE '%sale%' AND created_at >= date('now','localtime','-14 days')
    GROUP BY DATE(created_at)`)) console.log('  ' + v.join(' | '));

  console.log('\n== bills last 14d ==');
  for (const v of q(`SELECT COUNT(*), DATE(paid_at), COUNT(DISTINCT order_id) FROM bills
    WHERE paid_at >= date('now','localtime','-14 days') GROUP BY DATE(paid_at)`)) console.log('  ' + v.join(' | '));

  // liquor lines per day vs matching sale movements
  console.log('\n== liquor bill_items vs sale movements (last 14d) ==');
  const biCols = db.exec('PRAGMA table_info(bill_items)')[0].values.map(v => v[1]);
  console.log('bill_items cols:', biCols.join(', '));
  const lines = q(`SELECT bi.id, bi.quantity, mi.name, ii.id iid, ii.bottle_size_ml, mi.peg_size_ml, b.paid_at
    FROM bill_items bi
    JOIN bills b ON b.id = bi.bill_id
    JOIN menu_items mi ON mi.id = bi.menu_item_id
    JOIN inventory_items ii ON ii.id = mi.inventory_item_id
    WHERE ii.is_liquor=1 AND b.paid_at >= date('now','localtime','-14 days') AND (b.is_voided IS NULL OR b.is_voided=0)`);
  console.log(`  liquor lines: ${lines.length}`);
  let covered = 0; const missing = [];
  const col = hasBi ? 'bill_item_id' : 'notes';
  for (const L of lines) {
    let mv;
    if (hasBi) mv = q(`SELECT COUNT(*) FROM stock_movements WHERE bill_item_id=${L[0]} AND movement_type='out'`)[0][0];
    else mv = q(`SELECT COUNT(*) FROM stock_movements WHERE inventory_item_id=${L[3]} AND movement_type='out' AND reason LIKE '%sale%' AND created_at BETWEEN datetime('${L[6]}','-10 minutes') AND datetime('${L[6]}','+10 minutes')`)[0][0];
    if (mv > 0) covered++; else missing.push(L);
  }
  console.log(`  lines with a stock movement: ${covered}`);
  console.log(`  lines WITHOUT: ${missing.length}`);
  for (const m of missing.slice(0, 30)) console.log(`    bi ${m[0]} | ${m[2]} x${m[1]} | inv ${m[3]} | peg ${m[5] || 'sealed'} | paid ${m[6]}`);

  console.log('\n== any sale movements referencing nonexistent/voided bills? ==');
  console.log('  orphan sale movements (bill voided):', q(`SELECT COUNT(*) FROM stock_movements sm JOIN bill_items bi ON bi.id=sm.bill_item_id JOIN bills b ON b.id=bi.bill_id WHERE sm.reason LIKE '%sale%' AND b.is_voided=1`)[0][0]);
  console.log('  consumed_quantity set on:', q(`SELECT COUNT(*) FROM bill_items bi JOIN bills b ON b.id=bi.bill_id WHERE b.paid_at >= date('now','localtime','-14 days') AND bi.consumed_quantity>0`)[0][0], 'lines');
  db.close();
}).catch(e => { console.error('ERR', e); process.exit(1) });
