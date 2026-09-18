// Read-only: verify price source for recipe items via their ingredient RMs.
const X = require('xlsx');
const D = 'C:/Users/sachR/Downloads/';
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const LIQUOR_CATS = new Set(['whisky','strong beer','mild beer','wines','vodka','scotch','gin','rum','brandy','breezer']);

// Raw materials
const rmWb = X.readFile(D + 'RawMaterial_Report_2026_09_16_04_28_06.xlsx');
const rmRows = X.utils.sheet_to_json(rmWb.Sheets[rmWb.SheetNames[0]], { header: 1 });
const rmHdr = rmRows[4];
const col = (n) => rmHdr.indexOf(n);
const rmByName = {};
rmRows.slice(5).forEach(r => {
  if (!r[col('Name')]) return;
  rmByName[norm(r[col('Name')])] = {
    name: r[col('Name')], cat: r[col('Category')],
    purchasePrice: r[col('Purchase Price')], transferPrice: r[col('Transfer Price')],
    convQty: r[col('Conversion Qty')], consUnit: r[col('Consumption Unit')]
  };
});

// Recipes
const rcWb = X.readFile(D + 'Recipe_Report_2026_09_16_04_28_17.xls');
const rcRows = X.utils.sheet_to_json(rcWb.Sheets[rcWb.SheetNames[0]], { header: 1 });
const recipes = [];
rcRows.slice(5).forEach(r => {
  if (!r[1]) return;
  const ings = [];
  for (let c = 6; c + 2 < r.length; c += 4) {
    if (r[c]) ings.push({ rm: r[c], qty: r[c + 1], unit: r[c + 2] });
  }
  recipes.push({ item: r[1], ings });
});

// For liquor recipe items: show item -> ingredient RM -> RM prices
console.log('=== LIQUOR ITEM -> RM PRICE MAPPING (sample 25) ===');
let shown = 0, liqWithTransfer = 0, liqTotal = 0, liqMultiIng = 0;
for (const rc of recipes) {
  const rmRefs = rc.ings.map(i => rmByName[norm(i.rm)]).filter(Boolean);
  const isLiq = rmRefs.some(r => LIQUOR_CATS.has(norm(r.cat)));
  if (!isLiq) continue;
  liqTotal++;
  if (rc.ings.length > 1) liqMultiIng++;
  const rm0 = rmRefs[0];
  if (rm0 && rm0.transferPrice > 0) liqWithTransfer++;
  if (shown < 25) {
    shown++;
    const ingDesc = rc.ings.map(i => `${i.rm}[${i.qty}${i.unit}]`).join(' + ');
    const rmDesc = rmRefs.map(r => `${r.name}: purch=${r.purchasePrice} transf=${r.transferPrice}`).join(' | ');
    console.log(` ${rc.item}  =>  ${ingDesc}  =>  ${rmDesc}`);
  }
}
console.log(`\nliquor items: ${liqTotal} | with ingredient transferPrice>0: ${liqWithTransfer} | multi-ingredient: ${liqMultiIng}`);

// Same-name check: does item name ~= RM name (e.g. "8 Pm Whisky (30 Ml)" vs RM "8 Pm Whisky 30ml")?
console.log('\n=== ITEM NAME vs RM NAME similarity (liquor, sample 15) ===');
let s2 = 0;
for (const rc of recipes) {
  const rmRefs = rc.ings.map(i => rmByName[norm(i.rm)]).filter(Boolean);
  if (!rmRefs.some(r => LIQUOR_CATS.has(norm(r.cat)))) continue;
  if (s2++ >= 15) break;
  console.log(` item="${rc.item}"  rm="${rc.ings[0] ? rc.ings[0].rm : ''}"`);
}

// Food recipe items: ingredient RM prices
console.log('\n=== FOOD ITEM -> RM (sample 10) ===');
let f = 0;
for (const rc of recipes) {
  const rmRefs = rc.ings.map(i => rmByName[norm(i.rm)]).filter(Boolean);
  if (rmRefs.some(r => LIQUOR_CATS.has(norm(r.cat)))) continue;
  if (f++ >= 10) break;
  const ingDesc = rc.ings.map(i => `${i.rm}[${i.qty}${i.unit}]`).join(' + ');
  console.log(` ${rc.item}  =>  ${ingDesc}`);
}
