// Seeds counter TP stock from "counter Stock October 2026.xlsx" (parsed in _counter_book.json).
// qty = sealed closing + loose bottle fraction. delta = qty - current counter_stock.
// TP attribution: one synthetic confirmed purchase (excise_exempt=0) ->
// 'in' movements reference_type='purchase' -> TP pool (not NTP).
// Usage: node scripts/_load_counter_tp.js          (dry run)
//        node scripts/_load_counter_tp.js --apply  (backup + write)
const XLSX = require('xlsx');
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const APPLY = process.argv.includes('--apply');
const DBP = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
const DEV_DBP = path.join(process.env.APPDATA, 'samindra-dev', 'hotelbardost-app-c2a56036', 'clients', 'sarovar', 'samindra.db');
const BOOK_JSON = path.join(__dirname, '_counter_book.json');

function key(name, qtySize) {
  const s = String(name).toLowerCase().trim();
  let size = null;
  const m = s.match(/(\d+)\s*(l|lit\w*|ml)?\s*$/i);
  if (m) { let n = Number(m[1]); if (m[2] && /^l$|lit/i.test(m[2]) && n < 20) n *= 1000; if (n >= 10) size = n; }
  if (size == null && qtySize && Number(qtySize) >= 10) size = Number(qtySize);
  const stem = s.replace(/[^a-z0-9]/g, '').replace(/(\d+)(ml|l)?$/, '');
  return `${stem}|${size || ''}`;
}

initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(DBP));
  const all = (s, p = []) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };

  const { sealedNz = [], looseNz = [] } = JSON.parse(fs.readFileSync(BOOK_JSON, 'utf8'));
  const qty = new Map(); // name -> {qty,size}
  sealedNz.forEach((x) => qty.set(x.name, { qty: x.sealed, size: x.size, sealed: x.sealed, loose: 0 }));
  looseNz.forEach((x) => {
    const e = qty.get(x.name) || { qty: 0, size: x.size, sealed: 0, loose: 0 };
    e.loose = x.looseFrac; e.qty += x.looseFrac; qty.set(x.name, e);
  });

  const inv = all('SELECT id,name,store_stock,counter_stock,is_liquor,bottle_size_ml FROM inventory_items');
  const byKey = new Map();
  inv.forEach((v) => { const k = key(v[1], v[5]); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(v); });

  const plan = [], review = [];
  for (const [name, e] of qty) {
    const cands = byKey.get(key(name, e.size)) || [];
    if (!cands.length) { review.push({ name, ...e }); continue; }
    const v = cands[0];
    const cur = Number(v[3]);
    const delta = +(e.qty - cur).toFixed(4);
    plan.push({ sheet: name, invId: v[0], invName: v[1], sealed: e.sealed, loose: e.loose, bookQty: e.qty, cur, delta, skip: delta <= 0 });
  }

  const adds = plan.filter((p) => !p.skip);
  const skips = plan.filter((p) => p.skip);
  console.log(`book items: ${qty.size} | adds: ${adds.length} | skips: ${skips.length} | review: ${review.length}`);
  adds.forEach((p) => console.log(`  + ${p.sheet} -> [${p.invId}] ${p.invName}  counter ${p.cur} -> ${p.bookQty}  (sealed=${p.sealed} loose=${p.loose})`));
  skips.forEach((p) => console.log(`  ~ ${p.sheet} -> [${p.invId}] ${p.invName}  book ${p.bookQty} <= counter ${p.cur}`));
  review.forEach((p) => console.log(`  ? ${p.name} qty=${p.qty} (no match)`));
  console.log(`total bottles to counter: ${adds.reduce((a, p) => a + p.delta, 0).toFixed(2)}`);

  fs.writeFileSync(path.join(__dirname, '_counter_tp_plan.json'), JSON.stringify({ adds, skips, review }, null, 2));
  if (!APPLY) { console.log('\nDRY RUN — pass --apply to write.'); db.close(); return; }

  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
  const bak = DBP.replace(/samindra\.db$/, `samindra-pre-countertp-${stamp}.db`);
  fs.copyFileSync(DBP, bak);
  console.log('backup:', bak);

  const run = (s, p = []) => db.run(s, p);
  run('BEGIN');
  try {
    run(`INSERT INTO purchases (supplier_id, invoice_number, tp_number, tp_date, invoice_date, subtotal, tax_amount, total_amount, status, notes, created_at, created_by, excise_exempt)
         VALUES (NULL, 'CNT-TP-OPENING', 'COUNTER-TP-OPENING', '2026-10-31', '2026-10-31', 0, 0, 0, 'confirmed',
                 'Opening TP stock at counter per counter book Oct 2026', datetime('now','localtime'), 1, 0)`);
    const pid = all('SELECT last_insert_rowid()')[0][0];
    for (const p of adds) {
      run(`INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount)
           VALUES (?, ?, ?, ?, 'bottles', 0, 0, 0)`, [pid, p.invId, p.invName, p.delta]);
      run(`UPDATE inventory_items SET counter_stock=counter_stock+?, updated_at=datetime('now','localtime') WHERE id=?`, [p.delta, p.invId]);
      run('UPDATE inventory_items SET current_stock=store_stock+counter_stock WHERE id=?', [p.invId]);
      run(`INSERT INTO stock_movements (inventory_item_id, movement_type, quantity, reason, reference_type, reference_id, created_at)
           VALUES (?, 'in', ?, 'purchase', 'purchase', ?, datetime('now','localtime'))`, [p.invId, p.delta, pid]);
    }
    run('COMMIT');
    fs.writeFileSync(DBP, db.export());
    if (fs.existsSync(path.dirname(DEV_DBP))) fs.copyFileSync(DBP, DEV_DBP);
    console.log(`\nAPPLIED: purchase#${pid} + ${adds.length} TP counter loads.`);
  } catch (e) {
    run('ROLLBACK');
    console.error('FAILED — rolled back:', e.message);
  }
  db.close();
});
