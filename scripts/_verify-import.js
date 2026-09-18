// Verify import data flow with real client files + a seeded DB.
// Counts: source vs parsed vs matched vs new vs duplicate vs unresolved.
const { getSql, one, all } = require('../tests/db-helpers');
const { SCHEMA } = require('../database/schema');
const { MIGRATIONS: phase1 } = require('../database/phase1_foundation_migrations');
const { parseRawMaterialFile, parseRecipeFile } = require('../electron/utils/clientImportParser');
const { parseTpFile, groupIntoPurchases } = require('../electron/utils/tpParser');

const RM = 'C:/Users/sachR/Downloads/RawMaterial_Report_2026_09_16_04_28_06.xlsx';
const RC = 'C:/Users/sachR/Downloads/Recipe_Report_2026_09_16_04_28_17.xls';
const TP = 'C:/Users/sachR/Downloads/File/File/purchase/TPDetails (1).xls';

const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

(async () => {
  const SQL = await getSql();
  const db = new SQL.Database();
  db.run(SCHEMA);
  for (const m of phase1) m.up(db);
  // Seed a couple of existing items to exercise matching.
  db.run("INSERT INTO inventory_items (name,category,unit,is_liquor) VALUES ('White Paper','Grocery','Kg',0),('Old Monk','Liquor','bottles',1)");
  db.run("INSERT INTO menu_items (name,price,is_available) VALUES ('Chi Crispy',200,1)");

  // ---- RAW MATERIAL ----
  const rm = parseRawMaterialFile(RM);
  const rmNames = new Set();
  let rmDup = 0, rmMatched = 0, rmNew = 0, rmInactive = 0, rmNoConv = 0, rmNoUnit = 0;
  const existingInv = new Set(all(db, 'SELECT name FROM inventory_items').map(r => norm(r.name)));
  for (const it of rm.items) {
    const k = norm(it.name);
    if (rmNames.has(k)) { rmDup++; continue; }
    rmNames.add(k);
    if (existingInv.has(k)) rmMatched++; else rmNew++;
    if (!it.active) rmInactive++;
    if (it.conversion_qty == null) rmNoConv++;
    if (!it.consumption_unit) rmNoUnit++;
  }
  console.log('=== RAW MATERIAL ===');
  console.log('source rows:', rm.count, '| matched:', rmMatched, '| new:', rmNew, '| dup-in-file:', rmDup, '| inactive:', rmInactive);
  console.log('missing conversion_qty:', rmNoConv, '| missing consumption_unit:', rmNoUnit);
  const cats = {};
  rm.items.forEach(i => { cats[i.category || 'NONE'] = (cats[i.category || 'NONE'] || 0) + 1; });
  console.log('top categories:', Object.entries(cats).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => k + '=' + v).join(', '));

  // ---- RECIPE ----
  const rc = parseRecipeFile(RC);
  const existingMenu = new Set(all(db, 'SELECT name FROM menu_items').map(r => norm(r.name)));
  const existingRm = new Set(rm.items.map(i => norm(i.name)));
  let rcMenuMatched = 0, rcMenuNew = 0, rcInactive = 0, rcIngTotal = 0, rcIngMatched = 0, rcIngUnmatched = 0, rcIngNoQty = 0, rcIngNoUnit = 0;
  const units = {};
  for (const it of rc.items) {
    if (existingMenu.has(norm(it.name))) rcMenuMatched++; else rcMenuNew++;
    if (String(it.status).toLowerCase() !== 'active') rcInactive++;
    for (const ing of it.ingredients) {
      rcIngTotal++;
      if (existingRm.has(norm(ing.raw_material))) rcIngMatched++; else rcIngUnmatched++;
      if (ing.quantity == null) rcIngNoQty++;
      if (!ing.unit) rcIngNoUnit++; else units[ing.unit] = (units[ing.unit] || 0) + 1;
    }
  }
  console.log('=== RECIPE ===');
  console.log('source menu items:', rc.count, '| menu matched:', rcMenuMatched, '| menu new:', rcMenuNew, '| inactive:', rcInactive);
  console.log('ingredients total:', rcIngTotal, '| matched to raw materials:', rcIngMatched, '| unmatched:', rcIngUnmatched);
  console.log('ingredients missing qty:', rcIngNoQty, '| missing unit:', rcIngNoUnit);
  console.log('units used:', Object.entries(units).sort((a, b) => b[1] - a[1]).map(([k, v]) => k + '=' + v).join(', '));
  const itemsWithIng = rc.items.filter(i => i.ingredients.length > 0).length;
  console.log('menu items WITH >=1 ingredient:', itemsWithIng, '| with 0 ingredients:', rc.count - itemsWithIng);

  // ---- TP ----
  const tp = parseTpFile(TP);
  const tg = groupIntoPurchases(tp);
  console.log('=== TP ===');
  console.log('licensee:', tg.licensee, '| purchases:', tg.purchases.length, '| total lines:', tg.purchases.reduce((s, p) => s + p.lines.length, 0));
})();
