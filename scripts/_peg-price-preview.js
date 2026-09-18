// Preview derived liquor-item prices: full-unit = RM transferPrice;
// partial-pour peg = transferPrice * qty_ml / conversion_qty (rounded).
const X = require('xlsx');
const D = 'C:/Users/sachR/Downloads/';
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const LIQUOR_CATS = new Set(['whisky','strong beer','mild beer','wines','vodka','scotch','gin','rum','brandy','breezer','beer','wine','liquor']);

const rmWb = X.readFile(D + 'RawMaterial_Report_2026_09_16_04_28_06.xlsx');
const rmRows = X.utils.sheet_to_json(rmWb.Sheets[rmWb.SheetNames[0]], { header: 1 });
const rmHdr = rmRows[4];
const col = (n) => rmHdr.indexOf(n);
const rmByName = {};
rmRows.slice(5).forEach(r => {
  if (!r[col('Name')]) return;
  rmByName[norm(r[col('Name')])] = { name: r[col('Name')], cat: r[col('Category')], purch: +r[col('Purchase Price')] || 0, transf: +r[col('Transfer Price')] || 0, conv: +r[col('Conversion Qty')] || 0, consU: r[col('Consumption Unit')] };
});

const rcRows = X.utils.sheet_to_json(X.readFile(D + 'Recipe_Report_2026_09_16_04_28_17.xls').Sheets['Sheet1'], { header: 1 });
const items = [];
rcRows.slice(5).forEach(r => {
  if (!r[1]) return;
  const ings = [];
  for (let c = 6; c + 2 < r.length; c += 4) if (r[c]) ings.push({ rm: r[c], qty: +r[c + 1] || 0, unit: r[c + 2] });
  items.push({ item: r[1], ings });
});

let full = [], peg = [], noPrice = [];
for (const it of items) {
  const rm = rmByName[norm(it.ings[0]?.rm)];
  if (!rm || !LIQUOR_CATS.has(norm(rm.cat))) continue; // food items skip
  const ing = it.ings[0];
  const isPartial = /ml/i.test(String(ing.unit)) && rm.conv > 0 && ing.qty < rm.conv;
  if (isPartial) {
    if (rm.transf > 0) {
      const derived = Math.round(rm.transf * ing.qty / rm.conv);
      peg.push({ item: it.item, ml: ing.qty, bottle: rm.name, bottlePrice: rm.transf, bottleMl: rm.conv, derived });
    } else noPrice.push({ item: it.item, bottle: rm.name });
  } else {
    if (rm.transf > 0) full.push({ item: it.item, price: rm.transf, bottle: rm.name });
    else noPrice.push({ item: it.item, bottle: rm.name });
  }
}

console.log(`=== FULL-UNIT items (price = bottle transfer) : ${full.length} ===`);
full.slice(0, 12).forEach(f => console.log(`  ${f.item} = ₹${f.price}  (${f.bottle})`));
console.log(`\n=== PEG items (derived = bottle × ml/${'{bottleMl}'}) : ${peg.length} ===`);
peg.slice(0, 25).forEach(p => console.log(`  ${p.item} = ₹${p.derived}   [${p.ml}ml of ${p.bottle} @ ₹${p.bottlePrice}/${p.bottleMl}ml]`));
console.log(`\n=== NO PRICE (bottle transfer=0) : ${noPrice.length} ===`);
noPrice.forEach(n => console.log(`  ${n.item}  (${n.bottle})`));

// sanity: price-per-ml comparison peg vs bottle
console.log('\n=== spot check: does derived peg pricing look sane? ===');
['8 Pm Whisky (30 Ml)','8 Pm Whisky (60 Ml)','8 Pm Whisky (180 Ml)','Oaksmith Gold (60 Ml)','Romanov Apple (30 Ml)'].forEach(n => {
  const p = peg.find(x => x.item === n) || full.find(x => x.item === n);
  if (p) console.log(`  ${n} -> ₹${p.derived ?? p.price}`);
});
