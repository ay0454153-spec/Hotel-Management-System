// DEEPALI FINAL CLEAN — round 2.
// 1) Re-point open-order refs of #721 (O C 180ml) → #912 (OC 180ml Pet, same SKU)
//    so the row can be deleted without breaking open order #5.
// 2) Relink Xclamation Whisky 943-946 → inv 654 (was on the GIN sku 653).
// 3) DELETE every is_available=0 menu row (all sheet-extra/hidden rows gone).
// Run ONLY while HotelBarDost is closed.
//   node scripts/_deepali_final_clean.js [--dry]
const fs = require('fs');
const path = require('path');
const initSqlJs = require('../node_modules/sql.js');

const DRY = process.argv.includes('--dry');
const DB = path.join(process.env.APPDATA, 'samindra/clients/hotel-deepali/samindra.db');
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

function q(db, sql, params = []) {
  const st = db.prepare(sql); st.bind(params);
  const rows = [];
  while (st.step()) rows.push(st.getAsObject());
  st.free(); return rows;
}
const run = (db, sql, params = []) => db.run(sql, params);

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(new Uint8Array(fs.readFileSync(DB)));
  const log = { repointed: [], relinked: [], deleted: [], kept: [] };

  // ---------- 1) re-point order refs on #721 → #912 ----------
  for (const t of ['order_items', 'bar_order_items']) {
    const n = (q(db, `SELECT COUNT(*) c FROM ${t} WHERE menu_item_id=721`)[0] || {}).c || 0;
    if (n) {
      run(db, `UPDATE ${t} SET menu_item_id=912 WHERE menu_item_id=721`);
      log.repointed.push(`${t}: ${n} row(s) → #912 OC 180ml Pet`);
    }
  }

  // ---------- 2) Xclamation Whisky → correct whisky SKU ----------
  for (const id of [943, 944, 945, 946]) {
    const r = q(db, 'SELECT name, inventory_item_id FROM menu_items WHERE id=?', [id])[0];
    if (!r) continue;
    if (r.inventory_item_id !== 654) {
      run(db, 'UPDATE menu_items SET inventory_item_id=654 WHERE id=?', [id]);
      log.relinked.push(`${id} ${r.name} inv ${r.inventory_item_id} → 654`);
    }
  }

  // ---------- 2b) inv127 raw name mislabel: sheet says this SKU is
  // "Kingfisher Strong Premium Beer(OS)" (SCMKB0027896) — display_name is
  // right but the raw name still says Budweiser, which is what made the
  // pegs modal render "(Budweiser Premium King of Beer 500ml)" under KF.
  const inv127 = q(db, 'SELECT name FROM inventory_items WHERE id=127')[0];
  if (inv127 && inv127.name !== 'Kingfisher Strong Premium Beer 500ml (OS)') {
    run(db, `UPDATE inventory_items SET name='Kingfisher Strong Premium Beer 500ml (OS)' WHERE id=127`);
    log.relinked.push(`inv127 name "${inv127.name}" → "Kingfisher Strong Premium Beer 500ml (OS)"`);
  }

  // ---------- 3) delete ALL hidden rows (re-check refs at run time) ----------
  const hid = q(db, 'SELECT id, name FROM menu_items WHERE is_available=0 ORDER BY id');
  for (const r of hid) {
    let n = 0;
    for (const t of ['order_items', 'bill_items', 'kot_items', 'bar_order_items']) {
      try { n += (q(db, `SELECT COUNT(*) c FROM ${t} WHERE menu_item_id=?`, [r.id])[0] || {}).c || 0; } catch (e) {}
    }
    if (n > 0) { log.kept.push(`${r.id} ${r.name} (refs:${n} — left hidden)`); continue; }
    run(db, 'DELETE FROM menu_items WHERE id=?', [r.id]);
    log.deleted.push(`${r.id} ${r.name}`);
  }

  // ---------- verify ----------
  const verify = {
    total: q(db, 'SELECT COUNT(*) n FROM menu_items')[0].n,
    avail: q(db, 'SELECT COUNT(*) n FROM menu_items WHERE is_available=1')[0].n,
    hidden: q(db, 'SELECT COUNT(*) n FROM menu_items WHERE is_available=0')[0].n,
    dupNames: q(db, `SELECT lower(replace(replace(name,' ',''),'''','')) n, COUNT(*) c
                     FROM menu_items WHERE is_available=1 GROUP BY n HAVING c>1`),
    dupBarcodes: q(db, `SELECT barcode, COUNT(*) c FROM menu_items
                        WHERE barcode IS NOT NULL AND barcode != '' AND is_available=1
                        GROUP BY barcode HAVING c>1`),
    xcl: q(db, 'SELECT id,name,inventory_item_id FROM menu_items WHERE id IN (943,944,945,946)'),
  };

  console.log('=== APPLIED ===');
  log.repointed.forEach(x => console.log('REPOINTED:', x));
  log.relinked.forEach(x => console.log('RELINKED:', x));
  log.deleted.forEach(x => console.log('DELETED:', x));
  log.kept.forEach(x => console.log('KEPT-HIDDEN:', x));
  console.log('\n=== VERIFY ===');
  console.log(`total=${verify.total} avail=${verify.avail} hidden=${verify.hidden}`);
  console.log('dup live names:', JSON.stringify(verify.dupNames));
  console.log('dup live barcodes:', JSON.stringify(verify.dupBarcodes));
  console.log('xclamation links:', JSON.stringify(verify.xcl));

  if (!DRY) {
    const bak = DB.replace(/\.db$/, `.pre-final-clean-${stamp}.bak`);
    fs.copyFileSync(DB, bak);
    fs.writeFileSync(DB, Buffer.from(db.export()));
    console.log(`\nbackup: ${bak}\nDB written.`);
  } else console.log('\n--dry: nothing written.');
  db.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
