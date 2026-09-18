// Read-only: check name-match rates between the 3 client files.
const X = require('xlsx');
const D = 'C:/Users/sachR/Downloads/';

const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

// Menu items
const menuWb = X.readFile(D + 'Restaurant_Menu.xlsx');
const menuRows = X.utils.sheet_to_json(menuWb.Sheets[menuWb.SheetNames[0]], { header: 1 }).slice(1);
const menuNames = new Set(menuRows.filter(r => r[1]).map(r => norm(r[1])));

// Raw materials
const rmWb = X.readFile(D + 'RawMaterial_Report_2026_09_16_04_28_06.xlsx');
const rmRows = X.utils.sheet_to_json(rmWb.Sheets[rmWb.SheetNames[0]], { header: 1 });
const rmHdr = rmRows[4];
const rmNameIdx = rmHdr.indexOf('Name');
const rmCatIdx = rmHdr.indexOf('Category');
const rmNames = new Set();
const rmList = [];
rmRows.slice(5).forEach(r => {
  if (r[rmNameIdx]) { rmNames.add(norm(r[rmNameIdx])); rmList.push({ name: r[rmNameIdx], cat: r[rmCatIdx] }); }
});

// Recipes
const rcWb = X.readFile(D + 'Recipe_Report_2026_09_16_04_28_17.xls');
const rcRows = X.utils.sheet_to_json(rcWb.Sheets[rcWb.SheetNames[0]], { header: 1 });
const rcHdr = rcRows[4];
// cols: 0 ItemID, 1 ItemName, 2 ItemType, 5 ItemStatus, then groups of 4 starting at 6: RawMaterial,Qty,Unit,Area
const recipes = [];
rcRows.slice(5).forEach(r => {
  if (!r[1]) return;
  const ings = [];
  for (let c = 6; c + 2 < r.length; c += 4) {
    if (r[c]) ings.push({ rm: r[c], qty: r[c + 1], unit: r[c + 2] });
  }
  recipes.push({ item: r[1], type: r[2], status: r[5], ings });
});

console.log('=== RECIPE ITEM MATCH vs MENU ===');
let itemMatch = 0, itemMiss = [];
recipes.forEach(rc => {
  if (menuNames.has(norm(rc.item))) itemMatch++;
  else itemMiss.push(rc.item);
});
console.log(`items matched to menu: ${itemMatch}/${recipes.length}`);
console.log('unmatched items (first 30):');
itemMiss.slice(0, 30).forEach(n => console.log('  -', n));

console.log('\n=== RECIPE ITEM TYPE/STATUS ===');
const types = {}, statuses = {};
recipes.forEach(rc => { types[rc.type] = (types[rc.type] || 0) + 1; statuses[rc.status] = (statuses[rc.status] || 0) + 1; });
console.log('types:', JSON.stringify(types), 'statuses:', JSON.stringify(statuses));

console.log('\n=== RECIPE INGREDIENT MATCH vs RAW MATERIALS ===');
let ingTotal = 0, ingMatch = 0; const ingMiss = new Set();
recipes.forEach(rc => rc.ings.forEach(i => {
  ingTotal++;
  if (rmNames.has(norm(i.rm))) ingMatch++; else ingMiss.add(i.rm);
}));
console.log(`ingredients matched: ${ingMatch}/${ingTotal}`);
console.log(`unmatched ingredient names (${ingMiss.size}):`);
[...ingMiss].slice(0, 40).forEach(n => console.log('  -', n));

console.log('\n=== RECIPES WITH 0 INGREDIENTS ===');
const noIng = recipes.filter(r => r.ings.length === 0);
console.log(noIng.length + ' recipes have no ingredients');
noIng.slice(0, 15).forEach(r => console.log('  -', r.item));

console.log('\n=== MENU ITEMS NOT IN RECIPES (sample) ===');
const rcItemNames = new Set(recipes.map(r => norm(r.item)));
const menuOnly = menuRows.filter(r => r[1] && !rcItemNames.has(norm(r[1]))).map(r => r[1]);
console.log(`${menuOnly.length}/${menuNames.size} menu items have no recipe`);
menuOnly.slice(0, 15).forEach(n => console.log('  -', n));
