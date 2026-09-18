// Read-only: classify recipe items (liquor vs food), check price sources.
const X = require('xlsx');
const D = 'C:/Users/sachR/Downloads/';
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

const LIQUOR_CATS = new Set(['whisky', 'strong beer', 'mild beer', 'wines', 'vodka', 'scotch', 'gin', 'rum', 'brandy', 'breezer']);

// Raw materials with prices
const rmWb = X.readFile(D + 'RawMaterial_Report_2026_09_16_04_28_06.xlsx');
const rmRows = X.utils.sheet_to_json(rmWb.Sheets[rmWb.SheetNames[0]], { header: 1 });
const rmHdr = rmRows[4];
const col = (n) => rmHdr.indexOf(n);
const rmByName = {};
rmRows.slice(5).forEach(r => {
  if (!r[col('Name')]) return;
  rmByName[norm(r[col('Name')])] = {
    name: r[col('Name')], cat: r[col('Category')],
    purchaseUnit: r[col('Purchase Unit')], convQty: r[col('Conversion Qty')],
    consUnit: r[col('Consumption Unit')], purchasePrice: r[col('Purchase Price')],
    transferPrice: r[col('Transfer Price')], tax: r[col('Tax(%)')],
    excise: r[col('Excise Duty(in Amount)')], minStock: r[col('Minimum Stock Level')],
    reconPrice: r[col('Reconciliation price')]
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

// Classify: liquor item if ANY ingredient's RM category is a liquor cat
let liquorItems = [], foodItems = [], otherItems = [];
recipes.forEach(rc => {
  const cats = rc.ings.map(i => (rmByName[norm(i.rm)] || {}).cat).filter(Boolean);
  if (cats.some(c => LIQUOR_CATS.has(norm(c)))) liquorItems.push(rc.item);
  else foodItems.push(rc.item);
});
console.log(`recipe items classified: liquor=${liquorItems.length} food/other=${foodItems.length}`);

// Peg-size pattern check on liquor items
const pegPat = /\((\d+)\s*ml\)|(\d+)\s*ml/i;
let pegCount = 0;
liquorItems.forEach(n => { if (pegPat.test(n)) pegCount++; });
console.log(`liquor items with ml-size in name: ${pegCount}/${liquorItems.length}`);
console.log('sample liquor items:', liquorItems.slice(0, 15).join(' | '));

// Liquor raw materials: do they have prices?
console.log('\n=== LIQUOR RAW MATERIAL PRICE SAMPLE ===');
Object.values(rmByName).filter(r => LIQUOR_CATS.has(norm(r.cat))).slice(0, 15).forEach(r => {
  console.log(` ${r.name} | cat=${r.cat} | purch=${r.purchasePrice} | transfer=${r.transferPrice} | recon=${r.reconPrice} | tax=${r.tax} | excise=${r.excise} | unit=${r.purchaseUnit}/${r.consUnit} conv=${r.convQty}`);
});

// How many liquor RMs have a transfer/recon price (possible MRP)?
const liquorRMs = Object.values(rmByName).filter(r => LIQUOR_CATS.has(norm(r.cat)));
const withTransfer = liquorRMs.filter(r => r.transferPrice > 0).length;
const withRecon = liquorRMs.filter(r => r.reconPrice > 0).length;
const withPurchase = liquorRMs.filter(r => r.purchasePrice > 0).length;
console.log(`\nliquor RMs: ${liquorRMs.length} total | purchasePrice>0: ${withPurchase} | transferPrice>0: ${withTransfer} | reconPrice>0: ${withRecon}`);

// Food recipe items sample (non-liquor)
console.log('\n=== FOOD RECIPE ITEMS sample ===');
console.log(foodItems.slice(0, 20).join(' | '));

// Menu items matched to recipes (the 19)
const menuWb = X.readFile(D + 'Restaurant_Menu.xlsx');
const menuRows = X.utils.sheet_to_json(menuWb.Sheets[menuWb.SheetNames[0]], { header: 1 }).slice(1);
const menuNames = new Set(menuRows.filter(r => r[1]).map(r => norm(r[1])));
const matched = recipes.filter(rc => menuNames.has(norm(rc.item))).map(r => r.item);
console.log('\n=== 19 RECIPE ITEMS THAT MATCH MENU ===');
console.log(matched.join(' | '));
