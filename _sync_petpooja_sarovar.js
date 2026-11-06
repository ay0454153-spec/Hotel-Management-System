// Petpooja → Sarovar sync. Idempotent, dry-run by default.
// Applies: external_id backfill, menu barcode fills, inventory barcode (family EAN→linked SKU),
// menu_items.is_liquor fix, new area tiers (lobby/ac1/home_delivery), area_price_map Lobby→lobby.
// Reports (never auto-applies): price diffs, missing/extra items, recipe-link drift, barcode conflicts.
// Usage: node _sync_petpooja_sarovar.js [--apply]
//   --apply writes DB (takes timestamped backup first). CLOSE ELECTRON BEFORE --apply (saveDb clobber).
const fs = require('fs');
const path = require('path');
const os = require('os');
const initSqlJs = require('sql.js');

const APPLY = process.argv.includes('--apply');
const CSV = 'C:/Users/sachR/Downloads/Item_AreawisePrice_99722 (1).csv';
const XLS = 'C:/Users/sachR/Downloads/Recipe_Report_2026_11_06_04_39_15.xls';
const DBP = path.join(os.homedir(), 'AppData/Roaming/samindra/clients/sarovar/samindra.db');

const norm = s => (s || '').toLowerCase().replace(/\(\(\s*(\d+)\s*ml\s*\)\)/gi, ' $1ml').replace(/[^a-z0-9]/g, '');
const eanOf = x => /^\d{8,14}$/.test(x.short1) ? x.short1 : (/^\d{8,14}$/.test(x.sapCode) ? x.sapCode : (/^\d{8,14}$/.test(x.short2) ? x.short2 : ''));

function parseCsv(text) {
  const rows = []; let i = 0, field = '', row = [], inQ = false;
  const push = () => { row.push(field); field = ''; };
  while (i < text.length) {
    const c = text[i];
    if (inQ) { if (c === '"') { if (text[i + 1] === '"') { field += '"'; i += 2; continue; } inQ = false; i++; continue; } field += c; i++; continue; }
    if (c === '"') { inQ = true; i++; continue; }
    if (c === ',') { push(); i++; continue; }
    if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; push(); if (row.length > 1 || row[0] !== '') rows.push(row); row = []; i++; continue; }
    field += c; i++;
  }
  push(); if (row.length > 1 || row[0] !== '') rows.push(row);
  return rows;
}

const all = (db, q, p = []) => { const st = db.prepare(q); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o; };
const run = (db, q, p = []) => { const st = db.prepare(q); st.bind(p); st.step(); st.free(); };

(async () => {
  const report = { applied: APPLY, ops: {}, flagged: {} };

  // ---- load sources ----
  const csvRows = parseCsv(fs.readFileSync(CSV, 'utf8'));
  const hdr = csvRows[0];
  const areaCols = [];
  for (let c = 13; c < hdr.length; c += 2) areaCols.push({ area: hdr[c], priceCol: c, availCol: c + 1 });
  const csv = csvRows.slice(1).filter(r => r.length > 3 && r[2]).map(r => ({
    itemId: r[0], cat: r[1], name: r[2], sapCode: r[3] || '', short1: r[4] || '', short2: r[5] || '',
    base: parseFloat(r[10]) || 0,
    areas: Object.fromEntries(areaCols.map(a => [a.area, { price: parseFloat(r[a.priceCol]) || 0, avail: r[a.availCol] }]))
  }));

  const html = fs.readFileSync(XLS, 'utf8');
  const trs = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];
  const recRows = trs.map(r => [...r.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(m => m[1].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim()));
  const recs = recRows.filter(r => r.length >= 9 && r[2] === 'Item' && r[5] && r[5] !== 'RawMaterial')
    .map(r => ({ itemName: r[1], rm: r[5], qty: parseFloat(r[6]) || 0, unit: r[7] }));

  // ---- load DB ----
  if (APPLY) {
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const bak = path.join(path.dirname(DBP), `samindra-pre-petpooja-sync-${ts}.db`);
    fs.copyFileSync(DBP, bak);
    report.backup = bak;
  }
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DBP));

  const menus = all(db, `SELECT id,name,price,peg_size_ml,inventory_item_id,barcode,external_id,is_liquor FROM menu_items`);
  const items = all(db, `SELECT id,name,bottle_size_ml,is_liquor,barcode FROM inventory_items`);
  const invById = {}; items.forEach(x => invById[x.id] = x);
  const menuByNorm = {}; menus.forEach(x => (menuByNorm[norm(x.name)] ||= []).push(x));
  const invByNorm = {}; items.forEach(x => (invByNorm[norm(x.name)] ||= []).push(x));

  // ============ OP 1: external_id backfill ============
  let extFilled = 0;
  for (const x of csv) {
    const mi = (menuByNorm[norm(x.name)] || [])[0];
    if (!mi) continue;
    if ((!mi.external_id || mi.external_id === '') && x.itemId) {
      if (APPLY) run(db, `UPDATE menu_items SET external_id=? WHERE id=?`, [x.itemId, mi.id]);
      extFilled++;
    }
  }
  report.ops.external_id_filled = extFilled;

  // ============ OP 2: menu barcode fills + conflict flags ============
  let bcFilled = 0; const bcConflicts = [];
  for (const x of csv) {
    const e = eanOf(x); if (!e) continue;
    const mi = (menuByNorm[norm(x.name)] || [])[0];
    if (!mi) continue;
    if (!mi.barcode || mi.barcode === '') { if (APPLY) run(db, `UPDATE menu_items SET barcode=? WHERE id=?`, [e, mi.id]); bcFilled++; }
    else if (String(mi.barcode) !== e) bcConflicts.push({ item: x.name, db: mi.barcode, csv: e });
  }
  report.ops.menu_barcodes_filled = bcFilled;
  report.flagged.menu_barcode_conflicts = bcConflicts;

  // ============ OP 3: inventory barcode = family EAN on linked SKU ============
  // For each menu item carrying an EAN + a linked SKU: stamp the SKU's barcode if empty.
  // Multiple EANs may target one SKU (family has bottle EAN + multipack EAN) → first wins, rest flagged.
  let invBcFilled = 0; const invBcConflicts = []; const skuEan = {};
  for (const x of csv) {
    const e = eanOf(x); if (!e) continue;
    const mi = (menuByNorm[norm(x.name)] || [])[0];
    if (!mi || !mi.inventory_item_id) continue;
    const sku = invById[mi.inventory_item_id]; if (!sku) continue;
    const want = skuEan[sku.id] || sku.barcode || e;
    if (sku.barcode && sku.barcode !== '' && sku.barcode !== e) { invBcConflicts.push({ sku: sku.name, db: sku.barcode, csv: e, viaItem: x.name }); continue; }
    if (skuEan[sku.id] && skuEan[sku.id] !== e) { invBcConflicts.push({ sku: sku.name, kept: skuEan[sku.id], skipped: e, viaItem: x.name }); continue; }
    if ((!sku.barcode || sku.barcode === '') && !skuEan[sku.id]) {
      if (APPLY) run(db, `UPDATE inventory_items SET barcode=? WHERE id=?`, [e, sku.id]);
      skuEan[sku.id] = e; invBcFilled++;
    }
  }
  report.ops.inventory_barcodes_filled = invBcFilled;
  report.flagged.inventory_barcode_conflicts = invBcConflicts;

  // ============ OP 4: menu_items.is_liquor from linked SKU ============
  let liqFixed = 0;
  for (const m of menus) {
    const sku = m.inventory_item_id ? invById[m.inventory_item_id] : null;
    const want = sku ? sku.is_liquor : 0;
    if (m.is_liquor !== want) { if (APPLY) run(db, `UPDATE menu_items SET is_liquor=? WHERE id=?`, [want, m.id]); liqFixed++; }
  }
  report.ops.menu_is_liquor_fixed = liqFixed;

  // ============ OP 5: new area tiers ============
  const TIER_MAP = { 'Lobby': 'lobby', 'AC1': 'ac1', 'Home Delivery': 'home_delivery' };
  let tiersInserted = 0, tiersUpdated = 0;
  const existingTiers = {}; all(db, `SELECT menu_item_id,tier,price FROM menu_item_prices`).forEach(t => { (existingTiers[t.menu_item_id] ||= {})[t.tier] = t.price; });
  for (const x of csv) {
    const mi = (menuByNorm[norm(x.name)] || [])[0];
    if (!mi) continue;
    for (const [area, tk] of Object.entries(TIER_MAP)) {
      const a = x.areas[area]; if (!a || a.avail !== 'Yes' || !(a.price > 0)) continue;
      const cur = existingTiers[mi.id]?.[tk];
      if (APPLY) run(db, `INSERT INTO menu_item_prices (menu_item_id,tier,price) VALUES (?,?,?) ON CONFLICT(menu_item_id,tier) DO UPDATE SET price=excluded.price`, [mi.id, tk, a.price]);
      if (cur === undefined) tiersInserted++;
      else if (Math.abs(cur - a.price) > 0.01) tiersUpdated++;
      (existingTiers[mi.id] ||= {})[tk] = a.price;
    }
  }
  report.ops.new_tiers = { inserted: tiersInserted, updated: tiersUpdated };

  // ============ OP 6: area_price_map Lobby→lobby ============
  const apm = all(db, `SELECT value FROM settings WHERE key='area_price_map'`)[0];
  try {
    const map = JSON.parse(apm.value || '{}');
    if (map.Lobby !== 'lobby') {
      map.Lobby = 'lobby';
      if (APPLY) run(db, `UPDATE settings SET value=? WHERE key='area_price_map'`, [JSON.stringify(map)]);
      report.ops.area_price_map = { before: JSON.parse(apm.value), after: map };
    } else report.ops.area_price_map = 'already mapped';
  } catch (e) { report.flagged.area_price_map_error = String(e); }

  // ============ REPORT-ONLY: price diffs / missing / extra / link drift ============
  const priceDiffs = [], missing = [], drift = [];
  for (const x of csv) {
    const mi = (menuByNorm[norm(x.name)] || [])[0];
    if (!mi) { missing.push(x.name); continue; }
    if (Math.abs((mi.price || 0) - x.base) > 0.01) priceDiffs.push({ name: x.name, csv: x.base, db: mi.price });
  }
  const csvNorms = new Set(csv.map(x => norm(x.name)));
  const extra = menus.filter(m => !csvNorms.has(norm(m.name))).map(m => m.name);
  for (const rc of recs) {
    const mi = (menuByNorm[norm(rc.itemName)] || [])[0];
    if (!mi) { drift.push({ item: rc.itemName, issue: 'no menu item' }); continue; }
    const sku = mi.inventory_item_id ? invById[mi.inventory_item_id] : null;
    if (!sku || norm(sku.name) !== norm(rc.rm)) drift.push({ item: rc.itemName, rm: rc.rm, linkedSku: sku ? sku.name : null });
  }
  report.flagged.price_diffs_NOT_applied = priceDiffs; // client in-app edits win; review manually
  report.flagged.csv_items_missing = missing;
  report.flagged.menu_items_not_in_csv = extra;
  report.flagged.recipe_link_drift = drift;

  if (APPLY) {
    fs.writeFileSync(DBP, Buffer.from(db.export()));
    // sync-side effect notification is renderer concern; direct-write means app must relaunch anyway
  }
  fs.writeFileSync(path.join(__dirname, '_sync_petpooja_sarovar_report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report.ops, null, 2));
  console.log('flagged:', JSON.stringify({ bcConflicts: bcConflicts.length, invBcConflicts: invBcConflicts.length, priceDiffs: priceDiffs.length, missing: missing.length, extra: extra.length, drift: drift.length }));
  console.log(APPLY ? 'APPLIED + DB written. Backup: ' + report.backup : 'DRY RUN — pass --apply to write.');
})().catch(e => { console.error(e); process.exit(1); });
