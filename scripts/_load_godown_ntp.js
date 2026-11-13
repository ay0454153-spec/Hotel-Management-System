// Loads NTP stock into the sarovar DB from:
//  - C:/Users/sachR/Downloads/Godawn Stock Nov 2026.xlsx  -> store_stock
//  - C:/Users/sachR/Downloads/counter ntp.xlsx            -> counter_stock
// Matching: normalized (brand stem, size-ml) key vs inventory_items.
// Load model: delta = sheetQty - DB bucket. delta>0 => 'in' movement
// reason='manual_ntp_in' (no purchase ref => exempt/NTP pool). delta<=0 => flag.
// Usage: node scripts/_load_godown_ntp.js          (dry run)
//        node scripts/_load_godown_ntp.js --apply  (backup + write)
const XLSX = require('xlsx');
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const APPLY = process.argv.includes('--apply');
const DBP = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
const DEV_DBP = path.join(process.env.APPDATA, 'samindra-dev', 'hotelbardost-app-c2a56036', 'clients', 'sarovar', 'samindra.db');

// ---------- normalize: (stem, sizeMl) ----------
function key(name, qtySize) {
  const s = String(name).toLowerCase().trim();
  let size = null;
  const m = s.match(/(\d+)\s*(l|lit\w*|ml)?\s*$/i);
  if (m) {
    let n = Number(m[1]);
    if (m[2] && /^l$|lit/i.test(m[2]) && n < 20) n *= 1000; // 2l -> 2000
    if (n >= 10) size = n;
  }
  if (size == null && qtySize && Number(qtySize) >= 10) size = Number(qtySize);
  const stem = s.replace(/[^a-z0-9]/g, '').replace(/(\d+)(ml|l)?$/, '');
  return `${stem}|${size || ''}`;
}

// ---------- parse godown book ----------
function parseGodown() {
  const wb = XLSX.readFile('C:/Users/sachR/Downloads/Godawn Stock Nov 2026.xlsx');
  const rows = XLSX.utils.sheet_to_json(wb.Sheets['ClosingStock'], { header: 1, defval: '' });
  const blocks = [];
  for (let c = 0; c < rows[0].length; c++) {
    const v = rows[0][c];
    if (typeof v === 'string' && /^\d{2}\.\d{2}\.\d{4}$/.test(v.trim())) blocks.push({ date: v.trim(), close: c + 1 });
  }
  const items = [];
  for (let i = 2; i < rows.length; i++) {
    const r = rows[i];
    const name = String(r[0] || '').trim();
    if (!name) continue;
    let close = null;
    for (const b of blocks) {
      const v = r[b.close];
      if (v !== '' && v != null && !isNaN(Number(v))) close = Number(v);
    }
    if (close == null || close <= 0) continue;
    items.push({ name, qty: close, size: r[1] });
  }
  return items;
}

function parseCounter() {
  const wb = XLSX.readFile('C:/Users/sachR/Downloads/counter ntp.xlsx');
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
  return rows
    .filter((r) => String(r[0] || '').trim() && Number(r[1]) > 0)
    .map((r) => ({ name: String(r[0]).trim(), qty: Number(r[1]) }));
}

initSqlJs().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(DBP));
  const all = (s, p = []) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };

  const inv = all('SELECT id,name,store_stock,counter_stock,is_liquor,bottle_size_ml FROM inventory_items');
  const byKey = new Map();
  inv.forEach((v) => {
    const k = key(v[1], v[5]);
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(v);
  });

  const godown = parseGodown();
  const counter = parseCounter();
  console.log(`DB items: ${inv.length} | godown rows>0: ${godown.length} | counter rows: ${counter.length}`);

  const plan = [], review = [];
  for (const [entries, bucket] of [[godown, 'store'], [counter, 'counter']]) {
    for (const e of entries) {
      const cands = byKey.get(key(e.name, e.size)) || [];
      if (!cands.length) { review.push({ ...e, bucket }); continue; }
      const v = cands[0];
      const cur = bucket === 'store' ? Number(v[2]) : Number(v[3]);
      const delta = e.qty - cur;
      plan.push({ sheet: e.name, invId: v[0], invName: v[1], qty: e.qty, cur, delta, bucket, skip: delta <= 0 });
      if (cands.length > 1) plan[plan.length - 1].dupes = cands.length;
    }
  }

  const adds = plan.filter((p) => !p.skip);
  const skips = plan.filter((p) => p.skip);
  console.log(`\n=== PLAN: ${adds.length} adds | ${skips.length} skips | ${review.length} review ===`);
  adds.forEach((p) => console.log(`  + ${p.sheet} -> [${p.invId}] ${p.invName}  ${p.bucket} ${p.cur} -> ${p.qty}${p.dupes ? ' DUPES:' + p.dupes : ''}`));
  skips.forEach((p) => console.log(`  ~ ${p.sheet} -> [${p.invId}] ${p.invName}  sheet ${p.qty} <= DB ${p.bucket} ${p.cur}`));
  review.forEach((p) => console.log(`  ? ${p.name} qty=${p.qty} (${p.bucket})`));

  fs.writeFileSync(path.join(__dirname, '_ntp_load_plan.json'), JSON.stringify({ adds, skips, review }, null, 2));

  if (!APPLY) { console.log('\nDRY RUN — pass --apply to write.'); db.close(); return; }

  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
  const bak = DBP.replace(/samindra\.db$/, `samindra-pre-ntpload-${stamp}.db`);
  fs.copyFileSync(DBP, bak);
  console.log('backup:', bak);

  const run = (s, p = []) => db.run(s, p);
  run('BEGIN');
  try {
    for (const p of adds) {
      const col = p.bucket === 'store' ? 'store_stock' : 'counter_stock';
      run(`UPDATE inventory_items SET ${col}=${col}+?, updated_at=datetime('now','localtime') WHERE id=?`, [p.delta, p.invId]);
      run('UPDATE inventory_items SET current_stock=store_stock+counter_stock WHERE id=?', [p.invId]);
      run(`INSERT INTO stock_movements (inventory_item_id, movement_type, quantity, reason, created_at)
           VALUES (?, 'in', ?, 'manual_ntp_in', datetime('now','localtime'))`, [p.invId, p.delta]);
    }
    run('COMMIT');
    fs.writeFileSync(DBP, db.export());
    if (fs.existsSync(path.dirname(DEV_DBP))) fs.copyFileSync(DBP, DEV_DBP);
    console.log(`\nAPPLIED: ${adds.length} stock loads (${adds.filter(p=>p.bucket==='store').length} store, ${adds.filter(p=>p.bucket==='counter').length} counter).`);
  } catch (e) {
    run('ROLLBACK');
    console.error('FAILED — rolled back:', e.message);
  }
  db.close();
});
