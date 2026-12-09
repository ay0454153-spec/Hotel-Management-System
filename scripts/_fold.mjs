const items = [
  { id: 700, name: 'RS 30ml', peg_size_ml: 30, is_liquor: 1, inventory_item_id: 224, category_name: 'IMFL', liquor_family: 'IMFL' },
  { id: 64, name: 'RS 60ml', peg_size_ml: 60, is_liquor: 1, inventory_item_id: 224, category_name: 'IMFL', liquor_family: 'IMFL' },
  { id: 699, name: 'RS 90ml', peg_size_ml: 90, is_liquor: 1, inventory_item_id: 224, category_name: 'IMFL', liquor_family: 'IMFL' },
  { id: 21, name: 'RS 180ml', peg_size_ml: 180, is_liquor: 1, inventory_item_id: 224, category_name: 'IMFL', liquor_family: 'IMFL' },
  { id: 1071, name: 'RS Barrel 30ml', peg_size_ml: 30, is_liquor: 1, inventory_item_id: 597, category_name: 'IMFL', liquor_family: 'IMFL' },
];
const mod = await import('../src/components/pos/posUtils.js').catch(e => ({ err: e.message }));
if (mod.err) { console.log('IMPORT FAIL:', mod.err); process.exit(0) }
for (const i of items) console.log(`key(${i.name}) = ${mod.pegBrandKey(i)}`);
const groups = mod.groupByBrand(items);
console.log('GROUPS: ' + groups.length);
groups.forEach(g => console.log(`  ${g.label} -> ${g.items.length} items [${g.items.map(i => i.name).join(', ')}]`));
