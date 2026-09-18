// Deep analysis of client files.
const XLSX = require('xlsx');
const fs = require('fs');

// ---------- TPDetails: HTML table inside .xls ----------
console.log('===== TPDetails (HTML-in-xls) =====');
const wb = XLSX.readFile('C:/Users/sachR/Downloads/File/File/purchase/TPDetails (1).xls');
const ws = wb.Sheets[wb.SheetNames[0]];
const html = ws['A1'] ? String(ws['A1'].v) : '';
console.log('html length:', html.length);
// extract rows
const trs = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];
console.log('tr count:', trs.length);
const parseRow = (tr) => {
  const tds = tr.match(/<td[\s\S]*?<\/td>/gi) || [];
  return tds.map(td => td.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim());
};
trs.slice(0, 6).forEach((tr, i) => console.log(`TR${i}:`, JSON.stringify(parseRow(tr)).slice(0, 500)));
if (trs.length > 6) {
  console.log('...');
  trs.slice(-3).forEach((tr, i) => console.log(`TR${trs.length - 3 + i}:`, JSON.stringify(parseRow(tr)).slice(0, 500)));
}

// ---------- Recipe ----------
console.log('\n===== Recipe =====');
const rwb = XLSX.readFile('C:/Users/sachR/Downloads/Recipe_Report_2026_09_16_04_28_17.xls');
const rws = rwb.Sheets[rwb.SheetNames[0]];
const rrows = XLSX.utils.sheet_to_json(rws, { header: 1, defval: null, raw: true });
const rHeader = rrows[4];
console.log('header:', JSON.stringify(rHeader));
const rData = rrows.slice(5).filter(r => r && r[1]);
console.log('data rows:', rData.length);
const itemTypes = new Set(), statuses = new Set(), units = new Set(), areas = new Set();
let maxIng = 0, noIng = 0;
for (const r of rData) {
  itemTypes.add(r[2]); statuses.add(r[5]);
  let ing = 0;
  for (let g = 0; g < 4; g++) {
    const rm = r[6 + g * 4], qty = r[7 + g * 4], unit = r[8 + g * 4], area = r[9 + g * 4];
    if (rm) { ing++; units.add(unit); areas.add(area); }
  }
  maxIng = Math.max(maxIng, ing);
  if (ing === 0) noIng++;
}
console.log('itemTypes:', [...itemTypes], '| statuses:', [...statuses]);
console.log('units:', [...units], '| areas:', [...areas]);
console.log('max ingredients/item:', maxIng, '| items with 0 ingredients:', noIng);
console.log('sample multi-ing:', JSON.stringify(rData.find(r => r[10])).slice(0, 400));

// ---------- RawMaterial ----------
console.log('\n===== RawMaterial =====');
const mwb = XLSX.readFile('C:/Users/sachR/Downloads/RawMaterial_Report_2026_09_16_04_28_06.xlsx');
const mws = mwb.Sheets[mwb.SheetNames[0]];
const mrows = XLSX.utils.sheet_to_json(mws, { header: 1, defval: null, raw: true });
const mHeader = mrows[4];
console.log('header (' + mHeader.length + ' cols):', JSON.stringify(mHeader));
const mData = mrows.slice(5).filter(r => r && r[0]);
console.log('data rows:', mData.length);
const pUnits = new Set(), cUnits = new Set(), convs = new Set(), cats = new Set(), taxTypes = new Set(), taxPcts = new Set();
for (const r of mData) {
  pUnits.add(r[1]); convs.add(r[2]); cUnits.add(r[3]);
  taxTypes.add(r[6]); taxPcts.add(r[7]); cats.add(r[15]);
}
console.log('purchaseUnits:', [...pUnits]);
console.log('conversions:', [...convs]);
console.log('consumptionUnits:', [...cUnits]);
console.log('taxTypes:', [...taxTypes], '| tax%:', [...taxPcts]);
console.log('categories:', [...cats]);
// check a liquor-ish row
const liquor = mData.find(r => /whisky|rum|beer|vodka|wine|liquor|brandy/i.test(String(r[0])));
console.log('liquor sample:', JSON.stringify(liquor).slice(0, 500));
