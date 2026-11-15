// DEEPALI MENU SHEET-CLEAN — one-shot, idempotent.
// Truth = Dipali_Hotel_Menu_Master_SCM_Checked + Menu.xlsx.
// Actions: delete junk/hidden dups, hide non-sheet/dup rows (barcode freed),
// rename two glass-bottle rows to their sheet names, unhide Iconiq 180ml,
// relink two pours draining wrong SKUs, add Budweiser Mild 500ml can.
// Run ONLY while HotelBarDost is closed — sql.js flushes clobber file writes.
//   node scripts/_deepali_sheet_clean.js [--dry]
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
const exists = (db, id) => q(db, 'SELECT id FROM menu_items WHERE id=?', [id]).length > 0;

(async () => {
  const SQL = await initSqlJs();
  const buf = fs.readFileSync(DB);
  const db = new SQL.Database(new Uint8Array(buf));
  const log = { deleted: [], hidden: [], renamed: [], unhidden: [], relinked: [], added: [], skipped: [] };

  // ---------- 1) DELETE — junk + hidden dups, all refs:0 verified ----------
  for (const id of [1104, 261, 259, 260]) {
    if (!exists(db, id)) { log.skipped.push(`delete ${id} (gone)`); continue; }
    const nm = q(db, 'SELECT name FROM menu_items WHERE id=?', [id])[0].name;
    run(db, 'DELETE FROM menu_items WHERE id=?', [id]);
    log.deleted.push(`${id} ${nm}`);
  }

  // ---------- 2) HIDE — non-sheet rows + duplicate spellings ----------
  // Clear barcode too — a hidden row must never win a scan, and 665 holds the
  // Budweiser barcode needed for the new row below.
  const hides = [
    80,   // Kingfisher Strong 500ml — wrong SKU link (650ml) + wrong name/price
    92,   // KJ Strong 500ml — dup of 'KJ Strong 500ml can' (#870), wrong SKU
    282,  // Oaksmith gold 375ml — no 375ml SKU on sheet, linked to 180ml
    759,  // King Fisher Strong (650 Ml) — dup of #81 Kingfisher Strong 650ml
    869,  // KF Strong 500ml can (OS) — dup, holds dup barcode
    701,  // Royal Green (180 Ml) — dup of #29
    662,  // Carlsberg Strong 500ml can — dup of #764 (barcode row)
    665,  // KF Strong 500ml can — linked to Budweiser SKU, wrong cat, holds Budweiser bc
    760,  // KF Strong 500ml can — dup of #868 (barcode row)
    671,  // Jameson Irish 200ml ₹900 — dup of #855 (₹1100 = sheet, barcoded)
    286,  // Oaksmith Silver 180ml Pet — dup of #906 (barcoded)
    721,  // O C (180 Ml) — dup of #912 OC 180ml Pet
    722,  // O C (90 Ml) — dup pour + wrong link (Blenders Pride SKU)
    723,  // O C (60 Ml) — dup pour + wrong link (Dewar's 60ml SKU)
    724,  // O C (30 Ml) — dup pour + wrong link (IB 750ml SKU)
    738,  // I B (180 Ml) — dup of #25 IB 180ml
    161,  // Magic moments plain 180ml — dup of #732 'Magic Moments Plain 180ml Pet' (links the Pet SKU anyway)
    733,  // Magic Moments Plain 90ml — stale-priced dup (sheet ladder = 159/160)
    734,  // Magic Moments Plain 60ml — stale-priced dup
    // NB: Madera Red 375ml ×2 is INTENTIONAL — the master sheet lists both
    // spellings as separate SKUs (Madera vs Sula Madera). POS collapses them
    // to one chip; names stay sheet-verbatim.
  ];
  for (const id of hides) {
    if (!exists(db, id)) { log.skipped.push(`hide ${id} (gone)`); continue; }
    const nm = q(db, 'SELECT name, barcode FROM menu_items WHERE id=?', [id])[0];
    run(db, 'UPDATE menu_items SET is_available=0, barcode=NULL WHERE id=?', [id]);
    log.hidden.push(`${id} ${nm.name}${nm.barcode ? ' (freed bc ' + nm.barcode + ')' : ''}`);
  }

  // ---------- 3) RENAME to sheet Menu Name (glass-bottle rows mislabeled Pet) ----------
  const renames = [
    [800, 'Bacardi Limon 180ml'],   // inv 323 = glass SKU — sheet 'Bacardi Limon 180ml'
    [862, 'King Steven 180ml'],     // inv 593 = glass SKU — sheet 'King Steven 180ml'
  ];
  for (const [id, name] of renames) {
    if (!exists(db, id)) { log.skipped.push(`rename ${id} (gone)`); continue; }
    const old = q(db, 'SELECT name FROM menu_items WHERE id=?', [id])[0].name;
    run(db, 'UPDATE menu_items SET name=? WHERE id=?', [name, id]);
    log.renamed.push(`${id} "${old}" → "${name}"`);
  }

  // ---------- 4) UNHIDE — sheet SKU with no live row ----------
  if (exists(db, 736)) {
    run(db, 'UPDATE menu_items SET is_available=1 WHERE id=?', [736]);
    log.unhidden.push('736 Iconiq White 180ml');
  } else log.skipped.push('unhide 736 (gone)');

  // ---------- 5) RELINK — pours draining the wrong SKU ----------
  const relinks = [
    [914, 644], // OC 60ml was on Budweiser 650ml → OC Prestige 180ml Pet
    [865, 631], // King Steven 60ml was on Kingfisher 650ml → KS 180ml Pet
  ];
  for (const [id, inv] of relinks) {
    if (!exists(db, id)) { log.skipped.push(`relink ${id} (gone)`); continue; }
    const nm = q(db, 'SELECT name FROM menu_items WHERE id=?', [id])[0].name;
    run(db, 'UPDATE menu_items SET inventory_item_id=? WHERE id=?', [inv, id]);
    log.relinked.push(`${id} ${nm} → inv ${inv}`);
  }

  // ---------- 5b) REPRICE — lone surviving 30ml to pro-rata of sheet SP ----------
  // MM Plain 180ml Pet sheet SP ₹320 → 30ml = 53. Keeps a full 30/60/90 ladder
  // after the stale-priced dups above are hidden.
  if (exists(db, 735)) {
    run(db, 'UPDATE menu_items SET price=53 WHERE id=?', [735]);
    log.repriced = log.repriced || [];
    log.repriced.push('735 Magic Moments Plain 30ml ₹37 → ₹53 (sheet pro-rata)');
  }

  // ---------- 6) ADD — sheet item with no row ----------
  if (!q(db, "SELECT id FROM menu_items WHERE name='Budweiser Mild 500ml can'").length) {
    run(db, `INSERT INTO menu_items
      (category_id, name, description, price, is_available, inventory_item_id,
       peg_size_ml, barcode, created_at, category, is_liquor, external_id,
       import_source, short_code, recipe_exempt, track_stock)
      VALUES (42, 'Budweiser Mild 500ml can', '', 250, 1, 104,
              500, '8902246003758', datetime('now'), 'Mild Laqour', 1, NULL,
              'sheet_clean', NULL, 0, 1)`);
    log.added.push('Budweiser Mild 500ml can ₹250 → inv 104');
  } else log.skipped.push('add Budweiser Mild 500ml can (exists)');

  // ---------- verify ----------
  const verify = {
    dupNames: q(db, `SELECT lower(replace(replace(name,' ',''),'''','')) n, COUNT(*) c
                     FROM menu_items WHERE is_available=1 GROUP BY n HAVING c>1`),
    dupBarcodes: q(db, `SELECT barcode, COUNT(*) c FROM menu_items
                        WHERE barcode IS NOT NULL AND barcode != '' AND is_available=1
                        GROUP BY barcode HAVING c>1`),
    avail: q(db, 'SELECT COUNT(*) n FROM menu_items WHERE is_available=1')[0].n,
    hidden: q(db, 'SELECT COUNT(*) n FROM menu_items WHERE is_available=0')[0].n,
  };

  console.log('=== APPLIED ===');
  for (const k of ['deleted', 'hidden', 'renamed', 'unhidden', 'relinked', 'added', 'skipped'])
    log[k].forEach(x => console.log(`${k.toUpperCase()}: ${x}`));
  console.log('\n=== VERIFY ===');
  console.log(`avail=${verify.avail} hidden=${verify.hidden}`);
  console.log('dup live names:', verify.dupNames.length ? verify.dupNames : 'none');
  console.log('dup live barcodes:', verify.dupBarcodes.length ? verify.dupBarcodes : 'none');

  if (!DRY) {
    const bak = DB.replace(/\.db$/, `.pre-sheet-clean-${stamp}.bak`);
    fs.copyFileSync(DB, bak);
    fs.writeFileSync(DB, Buffer.from(db.export()));
    console.log(`\nbackup: ${bak}\nDB written.`);
  } else {
    console.log('\n--dry: nothing written.');
  }
  db.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
