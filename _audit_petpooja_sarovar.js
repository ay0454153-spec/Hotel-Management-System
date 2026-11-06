// AUDIT: Petpooja exports (Item_AreawisePrice CSV + Recipe_Report xls-HTML) vs sarovar client DB.
// Read-only. Works on a COPY of the live DB (app may be running — saveDb would clobber).
const fs = require('fs');
const path = require('path');
const os = require('os');
const initSqlJs = require('sql.js');

const CSV = 'C:/Users/sachR/Downloads/Item_AreawisePrice_99722 (1).csv';
const XLS = 'C:/Users/sachR/Downloads/Recipe_Report_2026_11_06_04_39_15.xls';
const DBP = path.join(os.homedir(), 'AppData/Roaming/samindra/clients/sarovar/samindra.db');
const TMP = path.join(os.tmpdir(), 'sarovar-audit-copy.db');

const norm = s => (s || '').toLowerCase().replace(/\(\(\s*(\d+)\s*ml\s*\)\)/gi, ' $1ml').replace(/[^a-z0-9]/g, '');
const sizeMl = s => { // last standalone number>=30 followed by ml context
  const m = [...(s || '').matchAll(/(\d+)\s*ml/gi)];
  if (m.length) return parseInt(m[m.length - 1][1], 10);
  return null;
};
const brandKey = s => (s || '').toLowerCase().replace(/\(\(\s*\d+\s*ml\s*\)\)/gi, '').replace(/\b\d+\s*ml\b/gi, '').replace(/[^a-z0-9]/g, '');

function parseCsv(text) {
  const rows = [];
  let i = 0, field = '', row = [], inQ = false;
  const push = () => { row.push(field); field = ''; };
  while (i < text.length) {
    const c = text[i];
    if (inQ) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i += 2; continue; } inQ = false; i++; continue; }
      field += c; i++; continue;
    }
    if (c === '"') { inQ = true; i++; continue; }
    if (c === ',') { push(); i++; continue; }
    if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      push(); if (row.length > 1 || row[0] !== '') rows.push(row); row = []; i++; continue;
    }
    field += c; i++;
  }
  push(); if (row.length > 1 || row[0] !== '') rows.push(row);
  return rows;
}

function all(db, sql, params = []) {
  const st = db.prepare(sql); st.bind(params);
  const out = []; while (st.step()) out.push(st.getAsObject()); st.free(); return out;
}

(async () => {
  // ---------- DB copy ----------
  fs.copyFileSync(DBP, TMP);
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(TMP));

  const out = { db: {}, csv: {}, recipe: {}, xref: {} };

  // ---------- DB snapshot ----------
  const items = all(db, `SELECT id,name,category,bottle_size_ml,unit,barcode,scm_item_code,is_liquor,excise_class,origin,mrp,cost_per_unit,current_stock,store_stock,counter_stock,preferred_supplier_id FROM inventory_items`);
  const menus = all(db, `SELECT id,name,category,price,peg_size_ml,inventory_item_id,short_code,barcode,is_available,recipe_exempt FROM menu_items`);
  const tiers = all(db, `SELECT menu_item_id,tier,price FROM menu_item_prices`);
  const recipes = all(db, `SELECT r.id AS recipe_id,r.menu_item_id,r.yield_servings,r.is_active,ri.inventory_item_id,ri.quantity,ri.unit,ri.source_name FROM recipes r JOIN recipe_ingredients ri ON ri.recipe_id=r.id`);
  const cats = all(db, `SELECT name,item_type FROM categories`);
  out.db.counts = { inventory_items: items.length, menu_items: menus.length, tiers: tiers.length, recipes: recipes.length, liquor: items.filter(x => x.is_liquor).length };
  out.db.categories = cats;
  out.db.schema_version = all(db, `SELECT MAX(version) v FROM schema_version`)[0].v;

  const invById = {}; items.forEach(x => invById[x.id] = x);
  const invByNorm = {}; items.forEach(x => (invByNorm[norm(x.name)] ||= []).push(x));
  const menuByNorm = {}; menus.forEach(x => (menuByNorm[norm(x.name)] ||= []).push(x));

  // ---------- CSV ----------
  const csvRows = parseCsv(fs.readFileSync(CSV, 'utf8'));
  const hdr = csvRows[0];
  const areaCols = [];
  for (let c = 13; c < hdr.length; c += 2) areaCols.push({ area: hdr[c], priceCol: c, availCol: c + 1 });
  const csv = csvRows.slice(1).filter(r => r.length > 3 && r[2]);
  const items2 = csv.map(r => ({
    itemId: r[0], cat: r[1], name: r[2], sapCode: r[3] || '', short1: r[4] || '', short2: r[5] || '',
    base: parseFloat(r[10]) || 0, container: r[11], dietary: r[12],
    areas: Object.fromEntries(areaCols.map(a => [a.area, { price: parseFloat(r[a.priceCol]) || 0, avail: r[a.availCol] }]))
  }));
  out.csv.total = items2.length;
  out.csv.areas = areaCols.map(a => a.area);
  out.csv.byCat = items2.reduce((m, x) => (m[x.cat] = (m[x.cat] || 0) + 1, m), {});
  const eanOf = x => /^\d{8,14}$/.test(x.short1) ? x.short1 : (/^\d{8,14}$/.test(x.sapCode) ? x.sapCode : (/^\d{8,14}$/.test(x.short2) ? x.short2 : ''));
  out.csv.barcodeStats = {
    sapCode: items2.filter(x => /^\d{8,14}$/.test(x.sapCode)).length,
    short1: items2.filter(x => /^\d{8,14}$/.test(x.short1)).length,
    short2: items2.filter(x => /^\d{8,14}$/.test(x.short2)).length,
    anyEan: items2.filter(x => eanOf(x)).length
  };
  out.csv.sampleShortCodes = items2.filter(x => eanOf(x)).slice(0, 15).map(x => ({ name: x.name, ean: eanOf(x) }));

  // ---------- Recipe report ----------
  const html = fs.readFileSync(XLS, 'utf8');
  const trs = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];
  const recRows = trs.map(r => [...r.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(m => m[1].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").trim()));
  const data = recRows.filter(r => r.length >= 9 && r[1] && r[2] === 'Item' || (r.length >= 9 && r[5] && r[6] && r[5] !== 'RawMaterial'));
  const recs = [];
  for (const r of data) {
    if (r[4] === 'ItemID' || r[5] === 'RawMaterial') continue;
    const rms = [];
    for (let c = 5; c + 3 < r.length + 1 && c + 2 < r.length; c += 4) {
      if (r[c]) rms.push({ rm: r[c], qty: parseFloat(r[c + 1]) || 0, unit: r[c + 2], area: r[c + 3] || '' });
    }
    if (!rms.length) continue;
    const itemName = r[1];
    recs.push({ itemName, sapCode: r[4] || '', rms });
  }
  out.recipe.total = recs.length;
  out.recipe.multiRm = recs.filter(x => x.rms.length > 1).length;
  out.recipe.multiRmSample = recs.filter(x => x.rms.length > 1).slice(0, 20);
  out.recipe.units = recs.reduce((m, x) => { x.rms.forEach(r => m[r.unit] = (m[r.unit] || 0) + 1); return m; }, {});
  out.recipe.sapCodesPresent = recs.filter(x => x.sapCode).length;

  // ---------- XREF: recipe item -> menu item -> SKU link ----------
  const xref = { matched: 0, noMenuItem: [], pegLinked: 0, unlinkedPeg: [], rmVsSku: { same: 0, diffBottle: 0, diff: [], topBottleStats: {} } };
  const sizeOfSku = s => s.bottle_size_ml || 0;
  for (const rc of recs) {
    const mn = norm(rc.itemName);
    const mi = (menuByNorm[mn] || [])[0];
    if (!mi) { xref.noMenuItem.push(rc.itemName); continue; }
    xref.matched++;
    const sku = mi.inventory_item_id ? invById[mi.inventory_item_id] : null;
    const rm0 = rc.rms[0];
    const rmIsPour = /ml/i.test(rm0.unit) && rc.rms.length === 1;
    if (mi.peg_size_ml) {
      xref.pegLinked++;
      if (!sku) { xref.unlinkedPeg.push(rc.itemName); continue; }
      // does linked SKU name match RM name?
      const rmNorm = norm(rm0.rm);
      const skuNorm = norm(sku.name);
      const rmBrand = brandKey(rm0.rm), skuBrand = brandKey(sku.name);
      if (rmNorm === skuNorm) xref.rmVsSku.same++;
      else if (rmBrand === skuBrand) { xref.rmVsSku.diffBottle++; xref.rmVsSku.diff.push({ item: rc.itemName, rm: rm0.rm, linkedSku: sku.name, skuSize: sizeOfSku(sku) }); }
      else xref.rmVsSku.diff.push({ item: rc.itemName, rm: rm0.rm, linkedSku: sku.name, skuSize: sizeOfSku(sku), brandMismatch: true });
      // "top bottle" check: does RM name reference the largest size? collect rm size vs all sku sizes of same brand
      const rmSize = sizeMl(rm0.rm);
      if (rmSize) {
        const family = items.filter(x => x.is_liquor && brandKey(x.name) === rmBrand);
        const maxSize = Math.max(...family.map(sizeOfSku), 0);
        const k = rmSize === maxSize ? 'rm_is_max' : 'rm_not_max';
        xref.rmVsSku.topBottleStats[k] = (xref.rmVsSku.topBottleStats[k] || 0) + 1;
      }
    }
  }
  out.xref = xref;

  // ---------- XREF: CSV item -> menu item ----------
  const csvX = { matched: 0, missing: [], priceDiffs: [], tierDiffs: 0, newInCsv: [], removedFromCsv: [] };
  const csvNorms = new Set();
  for (const x of items2) {
    const mn = norm(x.name);
    csvNorms.add(mn);
    const mi = (menuByNorm[mn] || [])[0];
    if (!mi) { csvX.missing.push(x.name); continue; }
    csvX.matched++;
    if (Math.abs((mi.price || 0) - x.base) > 0.01) csvX.priceDiffs.push({ name: x.name, csvBase: x.base, dbPrice: mi.price });
    const myTiers = tiers.filter(t => t.menu_item_id === mi.id);
    const tierMap = Object.fromEntries(myTiers.map(t => [t.tier, t.price]));
    const areaMap = { 'AC': 'ac', 'Restaurant': 'restaurant', 'Counter': 'counter', 'HUT': 'hut', 'Parcel': 'parcel', 'Home Delivery': 'home_delivery', 'Lobby': 'lobby', 'AC1': 'ac1' };
    for (const [area, ap] of Object.entries(x.areas)) {
      const tk = areaMap[area]; if (!tk) continue;
      if (ap.avail !== 'Yes') continue;
      if (tierMap[tk] !== undefined && Math.abs(tierMap[tk] - ap.price) > 0.01) csvX.tierDiffs++;
    }
  }
  // removed: db menu items not in csv
  for (const m of menus) if (!csvNorms.has(norm(m.name))) csvX.removedFromCsv.push(m.name);
  csvX.missingCount = csvX.missing.length;
  csvX.missing = csvX.missing.slice(0, 60);
  csvX.removedCount = csvX.removedFromCsv.length;
  csvX.removedFromCsv = csvX.removedFromCsv.slice(0, 60);
  csvX.priceDiffs = csvX.priceDiffs.slice(0, 60);
  out.csvX = csvX;

  // ---------- barcode xref ----------
  const bcX = { csvEan: out.csv.barcodeStats.anyEan, dbBarcode: items.filter(x => x.barcode).length + menus.filter(x => x.barcode).length,
    invBarcode: items.filter(x => x.barcode).length, menuBarcode: menus.filter(x => x.barcode).length,
    csvEanMatchedToDb: 0, csvEanUnmatched: [] };
  const dbBarcodes = new Set([...items.map(x => x.barcode), ...menus.map(x => x.barcode)].filter(Boolean));
  for (const x of items2) {
    const e = eanOf(x); if (!e) continue;
    if (dbBarcodes.has(e)) bcX.csvEanMatchedToDb++;
    else bcX.csvEanUnmatched.push({ name: x.name, ean: e });
  }
  bcX.csvEanUnmatched = bcX.csvEanUnmatched.slice(0, 60);
  out.barcode = bcX;

  // ---------- our peg links: what size SKU do pegs point to ----------
  const pegAnalysis = { pegItems: 0, linked: 0, bySize: {}, linksNotTop: [] };
  for (const m of menus) {
    if (!m.peg_size_ml) continue;
    pegAnalysis.pegItems++;
    const sku = m.inventory_item_id ? invById[m.inventory_item_id] : null;
    if (!sku) continue;
    pegAnalysis.linked++;
    const sz = sizeOfSku(sku);
    pegAnalysis.bySize[sz] = (pegAnalysis.bySize[sz] || 0) + 1;
    const rmBrand = brandKey(sku.name);
    const fam = items.filter(x => x.is_liquor && brandKey(x.name) === rmBrand);
    const maxSize = Math.max(...fam.map(sizeOfSku), 0);
    if (sz < maxSize) pegAnalysis.linksNotTop.push({ item: m.name, sku: sku.name, skuSize: sz, familyMax: maxSize });
  }
  out.pegAnalysis = pegAnalysis;
  out.pegAnalysis.linksNotTop = pegAnalysis.linksNotTop.slice(0, 80);
  out.pegAnalysis.linksNotTopCount = pegAnalysis.linksNotTop.length;

  fs.writeFileSync(path.join(__dirname, '_audit_petpooja_sarovar.json'), JSON.stringify(out, null, 2));
  // console summary
  console.log('=== DB ==='); console.log(out.db.counts, 'schema v' + out.db.schema_version);
  console.log('=== CSV ===', out.csv.total, 'rows;', 'areas:', out.csv.areas.join(','));
  console.log('byCat', JSON.stringify(out.csv.byCat));
  console.log('barcode stats', JSON.stringify(out.csv.barcodeStats));
  console.log('=== RECIPE ===', out.recipe.total, 'rows; multiRM', out.recipe.multiRm, 'units', JSON.stringify(out.recipe.units));
  console.log('=== XREF recipe->menu ===', JSON.stringify({ matched: out.xref.matched, noMenu: out.xref.noMenuItem.length, pegLinked: out.xref.pegLinked, unlinkedPeg: out.xref.unlinkedPeg.length, rmSame: out.xref.rmVsSku.same, rmDiffBottle: out.xref.rmVsSku.diffBottle, topBottle: out.xref.rmVsSku.topBottleStats }));
  console.log('=== XREF csv->menu ===', JSON.stringify({ matched: csvX.matched, missing: csvX.missingCount, removed: csvX.removedCount, priceDiffs: csvX.priceDiffs.length, tierDiffs: csvX.tierDiffs }));
  console.log('=== BARCODE ===', JSON.stringify({ csvEan: bcX.csvEan, invBc: bcX.invBarcode, menuBc: bcX.menuBarcode, matched: bcX.csvEanMatchedToDb, unmatched: bcX.csvEanUnmatched.length }));
  console.log('=== PEG LINKS ===', JSON.stringify({ pegItems: pegAnalysis.pegItems, linked: pegAnalysis.linked, bySize: pegAnalysis.bySize, linksNotTop: pegAnalysis.linksNotTopCount }));
  console.log('JSON written: _audit_petpooja_sarovar.json');
})().catch(e => { console.error(e); process.exit(1); });
