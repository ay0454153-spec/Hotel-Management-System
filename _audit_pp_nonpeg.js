// Second pass: non-peg recipe rows — is the RM name == linked SKU name? + recipes table truth + piece-item linkage
const fs = require('fs'), os = require('os'), path = require('path');
const norm = s => (s || '').toLowerCase().replace(/\(\(\s*(\d+)\s*ml\s*\)\)/gi, ' $1ml').replace(/[^a-z0-9]/g, '');
(async () => {
  const SQL = await require('sql.js')();
  const db = new SQL.Database(fs.readFileSync(path.join(os.tmpdir(), 'sarovar-audit-copy.db')));
  const all = (a, b, p = []) => { const q = typeof a === 'string' ? a : b; try { const st = db.prepare(q); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o; } catch (e) { console.error('QUERY FAIL:', String(q).slice(0, 120), '->', e.message); throw e; } };
  const items = all(db, `SELECT id,name,bottle_size_ml,unit,barcode,is_liquor FROM inventory_items`);
  const menus = all(db, `SELECT id,name,category,peg_size_ml,inventory_item_id,barcode,recipe_exempt,is_liquor FROM menu_items`);
  const invById = {}; items.forEach(x => invById[x.id] = x);
  const menuByNorm = {}; menus.forEach(x => (menuByNorm[norm(x.name)] ||= []).push(x));

  const html = fs.readFileSync('C:/Users/sachR/Downloads/Recipe_Report_2026_11_06_04_39_15.xls', 'utf8');
  const trs = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];
  const rows = trs.map(r => [...r.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(m => m[1].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim()));
  const recs = rows.filter(r => r.length >= 9 && r[2] === 'Item' && r[5] && r[5] !== 'RawMaterial').map(r => ({ itemName: r[1], rm: r[5], qty: parseFloat(r[6]) || 0, unit: r[7] }));

  const res = { nonPeg: 0, rmMatchesSku: 0, rmDiffSku: [], noLink: [], pegQtyMismatch: [], nonLiquorLinked: 0 };
  for (const rc of recs) {
    const mi = (menuByNorm[norm(rc.itemName)] || [])[0];
    if (!mi) continue;
    if (mi.peg_size_ml) {
      // also verify qty in recipe == our peg_size_ml
      if (Math.abs(rc.qty - mi.peg_size_ml) > 0.01) res.pegQtyMismatch.push({ item: rc.itemName, recipeQty: rc.qty, ourPeg: mi.peg_size_ml });
      continue;
    }
    res.nonPeg++;
    const sku = mi.inventory_item_id ? invById[mi.inventory_item_id] : null;
    if (!sku) { res.noLink.push({ item: rc.itemName, rm: rc.rm, cat: mi.category, exempt: mi.recipe_exempt }); continue; }
    if (norm(sku.name) === norm(rc.rm)) { res.rmMatchesSku++; if (!mi.is_liquor && mi.is_liquor === 0) res.nonLiquorLinked++; }
    else res.rmDiffSku.push({ item: rc.itemName, rm: rc.rm, linkedSku: sku.name, cat: mi.category });
  }
  console.log(JSON.stringify(res, null, 1));
  // truth-check recipes tables
  console.log('recipes rows:', all(db, 'SELECT COUNT(*) c FROM recipes')[0].c, '| recipe_ingredients rows:', all(db, 'SELECT COUNT(*) c FROM recipe_ingredients')[0].c);
  // non-liquor items without link and without exempt flag -> silent non-deduction?
  const dangling = menus.filter(m => !m.is_liquor && !m.inventory_item_id && !m.peg_size_ml && !m.recipe_exempt);
  console.log('non-liquor items with NO inventory link & not recipe_exempt:', dangling.length);
  console.log(dangling.slice(0, 40).map(d => d.name + ' [' + d.category + ']').join(' | '));
  // external_id coverage for future sync
  console.log('menu_items external_id set:', all(db, `SELECT COUNT(*) c FROM menu_items WHERE external_id IS NOT NULL AND external_id<>''`)[0].c);
})();
