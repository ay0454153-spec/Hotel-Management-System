// Apply compare_1.xls physical count as 17-Nov opening stock on a COPY of the backup.
// Original backup is never touched. Output: C:\Users\sachR\Downloads\hotelbardost-backup_16-11-fixed.db
//
// Per matched item:
//   counter_stock = tp_counter + loose_ml/bottle_size_ml + ntp_counter
//   store_stock   = tp_godown + ntp_godown
//   current_stock = store + counter
//   Pool markers stamped '2026-11-16 23:59:59' (count taken end of 16-Nov =
//   opening of 17-Nov): 'stock_set_tp' all-TP / 'stock_set_ntp' all-NTP /
//   pair 'stock_set_ntp'(ntp)+'stock_set'(phys) mixed -> replay lands pool=ntp, phys=total.
// Uncounted liquor stock zeroed (sheet is the count truth); Thumpsup de-liquored
// (beverage miscat); non-liquor negative buckets clamped to 0.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const XLSX = require('xlsx');
const svc = require('../services/excise/ExciseReportService');

const SRC = 'C:\\Users\\sachR\\Downloads\\hotelbardost-backup_16-11.db';
const DST = 'C:\\Users\\sachR\\Downloads\\hotelbardost-backup_16-11-fixed.db';
const XLS = 'C:\\Users\\sachR\\Downloads\\compare_1.xls';
const STAMP = '2026-11-16 23:59:59'; // end-of-day 16-Nov = opening 17-Nov
const NOTE = 'Opening physical count 17-Nov (stock sheet)';

function normName(n) { return String(n || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
function sizeOf(n) {
  const m = String(n || '').match(/(\d{2,4})\s*(ml)?\s*$/i) || String(n || '').match(/(\d{2,4})\s*ml\b/i);
  return m ? parseInt(m[1], 10) : null;
}
function stemOf(n) { return normName(String(n || '').replace(/(\d{2,4})\s*(ml)?\s*$/i, '')); }
const r3 = (v) => Math.round((Number(v) || 0) * 1000) / 1000;

(async () => {
  fs.copyFileSync(SRC, DST);
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DST));
  const q = (sql, p = []) => { const s = db.prepare(sql); s.bind(p); const r = []; while (s.step()) r.push(s.getAsObject()); s.free(); return r; };
  const run = (sql, p = []) => db.run(sql, p);

  const uid = (q('SELECT id FROM users ORDER BY id LIMIT 1')[0] || {}).id || 1;

  const items = q('SELECT id,name,category,bottle_size_ml,unit,is_liquor,store_stock,counter_stock,current_stock FROM inventory_items');
  const byNorm = new Map(), byStemSize = new Map();
  for (const it of items) {
    byNorm.set(normName(it.name), it);
    const k = stemOf(it.name) + '|' + (it.bottle_size_ml || sizeOf(it.name) || '');
    if (!byStemSize.has(k)) byStemSize.set(k, []);
    byStemSize.get(k).push(it);
  }

  const wb = XLSX.readFile(XLS);
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
  const data = rows.slice(1).filter(r => String(r[0] || '').trim());

  const usedIds = new Set();
  const applied = [], skipped = [];

  db.run('BEGIN');
  let movCount = 0;
  const insMov = db.prepare(`INSERT INTO stock_movements
    (inventory_item_id, movement_type, quantity, reference_type, reference_id, reason, notes, created_by, created_at)
    VALUES (?, 'adjustment', ?, 'opening_count', NULL, ?, ?, ?, ?)`);

  function match(name) {
    let it = byNorm.get(normName(name));
    if (it) return it;
    const k = stemOf(name) + '|' + (sizeOf(name) || '');
    const cand = byStemSize.get(k) || [];
    if (cand.length === 1) return cand[0];
    if (cand.length > 1) return cand.find(c => !usedIds.has(c.id)) || cand[0];
    const stem = stemOf(name);
    const cands = items.filter(i => stemOf(i.name) === stem);
    if (cands.length === 1) return cands[0];
    if (cands.length > 1) { const sz = sizeOf(name); return cands.find(c => (c.bottle_size_ml || sizeOf(c.name)) === sz) || null; }
    return null;
  }

  for (const r of data) {
    const name = String(r[0]).trim();
    const tpCtr = Number(r[1]) || 0, looseMl = Number(r[2]) || 0;
    const tpGod = Number(r[4]) || 0, ntpCtr = Number(r[5]) || 0, ntpGod = Number(r[6]) || 0;
    const it = match(name);
    if (!it) { skipped.push(name); continue; }
    usedIds.add(it.id);
    const sizeMl = Number(it.bottle_size_ml) || sizeOf(it.name) || 0;
    const loose = sizeMl > 0 ? looseMl / sizeMl : 0;
    const counter = r3(tpCtr + loose + ntpCtr);
    const store = r3(tpGod + ntpGod);
    const phys = r3(counter + store);
    const ntp = r3(ntpCtr + ntpGod);

    run(`UPDATE inventory_items SET store_stock=?, counter_stock=?, current_stock=?, updated_at=datetime('now','localtime') WHERE id=?`,
      [store, counter, phys, it.id]);

    const isLiq = Number(it.is_liquor) === 1;
    if (isLiq) {
      if (ntp <= 0) { insMov.run([it.id, phys, 'stock_set_tp', NOTE, uid, STAMP]); movCount++; }
      else if (Math.abs(ntp - phys) < 0.0005) { insMov.run([it.id, phys, 'stock_set_ntp', NOTE, uid, STAMP]); movCount++; }
      else {
        insMov.run([it.id, ntp, 'stock_set_ntp', NOTE + ' — NTP portion', uid, STAMP]); movCount++;
        insMov.run([it.id, phys, 'stock_set', NOTE + ' — physical total', uid, STAMP]); movCount++;
      }
    } else {
      insMov.run([it.id, phys, 'stock_set', NOTE, uid, STAMP]); movCount++;
    }
    applied.push({ id: it.id, name: it.name, phys, ntp });
  }

  // --- Uncounted liquor items with stock -> zero (count sheet is the truth)
  const zeroed = [];
  for (const it of items) {
    if (Number(it.is_liquor) !== 1 || usedIds.has(it.id)) continue;
    const has = Math.abs(it.store_stock) > 0.001 || Math.abs(it.counter_stock) > 0.001;
    if (!has) continue;
    run(`UPDATE inventory_items SET store_stock=0, counter_stock=0, current_stock=0, updated_at=datetime('now','localtime') WHERE id=?`, [it.id]);
    insMov.run([it.id, 0, 'stock_set_tp', 'Not on 17-Nov physical count — zeroed', uid, STAMP]); movCount++;
    zeroed.push({ id: it.id, name: it.name, was: r3((it.store_stock || 0) + (it.counter_stock || 0)) });
  }

  // --- Cd Thumpsup: beverages miscategorized as liquor -> de-liquor (keeps physical stock, leaves liquor register)
  const deliq = [];
  for (const it of items) {
    if (/^cd thumpsup/i.test(it.name) && Number(it.is_liquor) === 1) {
      run(`UPDATE inventory_items SET is_liquor=0, category='Beverages', updated_at=datetime('now','localtime') WHERE id=?`, [it.id]);
      deliq.push({ id: it.id, name: it.name });
    }
  }

  // --- Non-liquor negative buckets -> clamp to 0 (physically impossible)
  const clamped = [];
  for (const it of items) {
    if (Number(it.is_liquor) === 1 || usedIds.has(it.id)) continue;
    const s = Number(it.store_stock) || 0, c = Number(it.counter_stock) || 0;
    if (s < -0.001 || c < -0.001) {
      const ns = Math.max(0, s), nc = Math.max(0, c);
      run(`UPDATE inventory_items SET store_stock=?, counter_stock=?, current_stock=?, updated_at=datetime('now','localtime') WHERE id=?`,
        [ns, nc, r3(ns + nc), it.id]);
      insMov.run([it.id, r3(ns + nc), 'stock_set', 'Negative-bucket clamp (17-Nov cleanup)', uid, STAMP]); movCount++;
      clamped.push({ id: it.id, name: it.name, from: [s, c], to: [ns, nc] });
    }
  }
  insMov.free();
  db.run('COMMIT');

  // ---------- VERIFY on the fixed file ----------
  const verify = new SQL.Database(db.export());
  const pools = svc.getStockPools(verify);
  const poolMap = new Map(pools.map(p => [p.inventory_item_id, p]));
  const vq = (sql, p = []) => { const s = verify.prepare(sql); s.bind(p); const r = []; while (s.step()) r.push(s.getAsObject()); s.free(); return r; };

  const mism = [];
  for (const a of applied) {
    const row = vq('SELECT id,is_liquor,store_stock,counter_stock,current_stock FROM inventory_items WHERE id=?', [a.id])[0];
    if (Math.abs(row.current_stock - a.phys) > 0.005) mism.push({ name: a.name, kind: 'phys', exp: a.phys, got: row.current_stock });
    if (Number(row.is_liquor) === 1) {
      const p = poolMap.get(a.id);
      const ntpGot = p ? p.non_tp : null;
      if (ntpGot == null || Math.abs(ntpGot - Math.min(a.ntp, Math.max(0, a.phys))) > 0.005) {
        mism.push({ name: a.name, kind: 'ntp', exp: a.ntp, got: ntpGot });
      }
    }
  }
  const negAfter = vq(`SELECT COUNT(*) n FROM inventory_items WHERE store_stock < -0.001 OR counter_stock < -0.001`)[0].n;
  const mirror = vq(`SELECT COUNT(*) n FROM inventory_items WHERE ABS(current_stock-(store_stock+counter_stock))>0.001`)[0].n;
  const movs = vq(`SELECT COUNT(*) n FROM stock_movements WHERE created_at=?`, [STAMP])[0].n;
  const totals = vq(`SELECT ROUND(SUM(store_stock),1) s, ROUND(SUM(counter_stock),1) c, ROUND(SUM(current_stock),1) t FROM inventory_items`)[0];

  const out = { applied: applied.length, movCount, movsAtStamp: movs, skipped, zeroed, deliq, clamped, mismatches: mism, negAfter, mirrorMismatch: mirror, totals };
  fs.writeFileSync(path.join(__dirname, '_apply_stockfix1611_out.json'), JSON.stringify(out, null, 2));

  if (mism.length === 0 && negAfter === 0 && mirror === 0) {
    fs.writeFileSync(DST, Buffer.from(verify.export()));
    console.log('VERIFY PASS -> wrote', DST);
  } else {
    console.log('VERIFY ISSUES — file NOT final-written. mism:', mism.length, 'neg:', negAfter, 'mirror:', mirror);
    mism.slice(0, 20).forEach(m => console.log(' ', JSON.stringify(m)));
  }
  console.log(JSON.stringify({ applied: applied.length, movCount, skipped: skipped.length, zeroed: zeroed.length, deliq: deliq.length, clamped: clamped.length, totals }, null, 2));
  console.log('SKIPPED:', skipped.join(' | '));
  console.log('ZEROED:', zeroed.map(z => `${z.name}(${z.was})`).join(' | '));
})().catch(e => { console.error(e); process.exit(1); });
