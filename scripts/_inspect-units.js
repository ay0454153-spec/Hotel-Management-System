// Inspect all recipe ingredient rows using bottel/bottal units.
const { parseRecipeFile, parseRawMaterialFile } = require('../electron/utils/clientImportParser');
const RC = 'C:/Users/sachR/Downloads/Recipe_Report_2026_09_16_04_28_17.xls';
const RM = 'C:/Users/sachR/Downloads/RawMaterial_Report_2026_09_16_04_28_06.xlsx';

const rc = parseRecipeFile(RC);
const rm = parseRawMaterialFile(RM);
const rmByName = new Map(rm.items.map(i => [i.name.trim().toLowerCase(), i]));

const rows = [];
for (const it of rc.items) {
  for (const ing of it.ingredients) {
    const u = String(ing.unit || '').toLowerCase();
    if (u === 'bottel' || u === 'bottal') {
      const rmItem = rmByName.get(ing.raw_material.trim().toLowerCase());
      rows.push({
        menu_item: it.name,
        raw_material: ing.raw_material,
        unit: ing.unit,
        qty: ing.quantity,
        rm_purchase_unit: rmItem ? rmItem.purchase_unit : null,
        rm_consumption_unit: rmItem ? rmItem.consumption_unit : null,
        rm_conversion_qty: rmItem ? rmItem.conversion_qty : null,
      });
    }
  }
}
console.log('Total bottel/bottal rows:', rows.length);
console.log('bottel:', rows.filter(r => r.unit.toLowerCase() === 'bottel').length, '| bottal:', rows.filter(r => r.unit.toLowerCase() === 'bottal').length);
console.log('\n--- All rows ---');
rows.forEach((r, i) => {
  console.log(`${i + 1}. [${r.menu_item}] ${r.raw_material} | qty=${r.qty} ${r.unit} | RM: purchase=${r.rm_purchase_unit} conv=${r.rm_conversion_qty} consumption=${r.rm_consumption_unit}`);
});
// Distinct raw materials + their units
const rmUnits = {};
rows.forEach(r => {
  const k = r.raw_material;
  if (!rmUnits[k]) rmUnits[k] = { qtys: new Set(), rm: r };
  rmUnits[k].qtys.add(r.qty);
});
console.log('\n--- Distinct raw materials using bottel/bottal ---');
Object.entries(rmUnits).forEach(([k, v]) => {
  console.log(`${k} | RM purchase=${v.rm.rm_purchase_unit} conv=${v.rm.rm_conversion_qty} consumption=${v.rm.rm_consumption_unit} | recipe qtys: ${[...v.qtys].join(',')}`);
});
