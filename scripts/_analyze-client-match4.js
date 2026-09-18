// Read-only: for peg items, does a same-size RM exist with its own price?
const X = require('xlsx');
const D = 'C:/Users/sachR/Downloads/';
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const LIQUOR_CATS = new Set(['whisky','strong beer','mild beer','wines','vodka','scotch','gin','rum','brandy','breezer']);

const rmWb = X.readFile(D + 'RawMaterial_Report_2026_09_16_04_28_06.xlsx');
const rmRows = X.utils.sheet_to_json(rmWb.Sheets[rmWb.SheetNames[0]], { header: 1 });
const rmHdr = rmRows[4];
const col = (n) => rmHdr.indexOf(n);
const rmByName = {};
rmRows.slice(5).forEach(r => {
  if (!r[col('Name')]) return;
  rmByName[norm(r[col('Name')])] = { name: r[col('Name')], cat: r[col('Category')], purch: r[col('Purchase Price')], transf: r[col('Transfer Price')], conv: r[col('Conversion Qty')], consU: r[col('Consumption Unit')] };
});

const rcWb = X.readFile(D + 'Recipe_Report_2026_09_16_04_28_17.xls');
const rcRows = X.utils.sheet_to_json(rcWb.Sheets[rcWb.SheetNames[0]], { header: 1 });
const recipes = [];
rcRows.slice(5).forEach(r => {
  if (!r[1]) return;
  const ings = [];
  for (let c = 6; c + 2 < r.length; c += 4) if (r[c]) ings.push({ rm: r[c], qty: r[c + 1], unit: r[c + 2] });
  recipes.push({ item: r[1], ings });
});

// Peg items: name contains (NN Ml) and ingredient unit is ML (partial pour from bottle)
// vs full-unit items: ingredient qty=1 unit=bottel/NOS/Piece
let pegPour = [], fullUnit = [], other = [];
for (const rc of recipes) {
  const rmRefs = rc.ings.map(i => rmByName[norm(i.rm)]).filter(Boolean);
  if (!rmRefs.some(r => LIQUOR_CATS.has(norm(r.cat)))) continue;
  const ing = rc.ings[0];
  const rm = rmRefs[0];
  const isPartialMl = ing && /ml/i.test(String(ing.unit)) && rm && rm.conv > 0 && ing.qty < rm.conv;
  const m = String(rc.item).match(/(\d+)\s*ml/i);
  if (isPartialMl) pegPour.push({ item: rc.item, ing, rm, itemMl: m ? +m[1] : null });
  else fullUnit.push({ item: rc.item, ing, rm });
}

console.log(`liquor items: partial-pour pegs=${pegPour.length} | full-unit=${fullUnit.length}`);
console.log('\n=== PARTIAL-POUR PEG ITEMS (consume Xml from bottle) sample 20 ===');
pegPour.slice(0, 20).forEach(p => console.log(` ${p.item} => ${p.ing.rm} [${p.ing.qty}${p.ing.unit} of ${p.rm.conv}${p.rm.consU}] bottle transf=${p.rm.transf}`));

// For partial pours: does a same-size RM exist? e.g. item brand + "30ml"
console.log('\n=== does a same-size RM exist for peg items? ===');
let sameSize = 0, noSameSize = [];
pegPour.forEach(p => {
  if (!p.itemMl) { noSameSize.push(p.item + ' (no ml in name)'); return; }
  const base = norm(p.item).replace(/\(.*?\)/g, '').replace(/\d+\s*ml/g, '').trim();
  const cand = Object.keys(rmByName).find(k => k.includes(base.split(' ')[0]) && k.includes(p.itemMl + 'ml'));
  if (cand) { sameSize++; }
  else noSameSize.push(`${p.item} -> only bottle RM "${p.rm.name}"`);
});
console.log(`peg items with a same-size RM in report: ${sameSize}/${pegPour.length}`);
noSameSize.slice(0, 20).forEach(s => console.log('  -', s));

// Full-unit items: price = transferPrice?
console.log('\n=== FULL-UNIT ITEMS: transfer price coverage ===');
const noTransf = fullUnit.filter(f => !f.rm || !(f.rm.transf > 0));
console.log(`full-unit items: ${fullUnit.length} | missing transferPrice: ${noTransf.length}`);
noTransf.slice(0, 15).forEach(f => console.log(`  - ${f.item} -> ${f.rm ? f.rm.name : '??'} transf=${f.rm ? f.rm.transf : '?'}`));
