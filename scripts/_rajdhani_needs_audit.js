// What does the Rajdhani ready DB need so POS brand tiles work like his screen
// (peg chips 30/60/90 + bottle chips)? Audit only, no writes.
const fs = require('fs');
const initSqlJs = require('sql.js');
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

(async () => {
  const S = await initSqlJs();
  const d = new S.Database(fs.readFileSync('C:/Users/sachR/Downloads/HotelRajdhani_Ready_19Nov2026.db'));
  const q = s => { const r = d.exec(s); return r.length ? r[0].values : []; };
  const o = s => { const v = q(s); return v.length ? v[0][0] : null; };

  console.log('=== current state ===');
  console.log('peg menu items:', o('SELECT COUNT(*) FROM menu_items WHERE peg_size_ml IS NOT NULL'));
  console.log('sealed (bottle) menu items:', o('SELECT COUNT(*) FROM menu_items WHERE peg_size_ml IS NULL AND inventory_item_id IS NOT NULL'));
  console.log('unlinked menu items:', o('SELECT COUNT(*) FROM menu_items WHERE inventory_item_id IS NULL'));

  console.log('\n=== liquor SKUs WITHOUT a menu item (invisible on POS) ===');
  const noMenu = q(`SELECT i.id, i.name, i.bottle_size_ml, i.current_stock
    FROM inventory_items i WHERE i.is_liquor=1 AND NOT EXISTS
    (SELECT 1 FROM menu_items m WHERE m.inventory_item_id=i.id)`);
  console.log(noMenu.length, 'SKUs');
  noMenu.forEach(r => console.log('  ', r.join(' | ')));

  console.log('\n=== stocked SKUs with NO menu item (stock he can\'t sell) ===');
  const stockNoMenu = noMenu.filter(r => r[3] > 0);
  console.log(stockNoMenu.length ? stockNoMenu.map(r => `  ${r[1]} stock=${r[3]}`).join('\n') : 'none');

  console.log('\n=== peg-eligible brands (have a 180ML SKU = peg drain source) ===');
  const byBrand = new Map();
  for (const [id, name, size, stock] of q('SELECT id, name, bottle_size_ml, current_stock FROM inventory_items WHERE is_liquor=1')) {
    const stem = norm(String(name).replace(/\s*\d+\s*(ml|ltr)\s*$/i, ''));
    if (!byBrand.has(stem)) byBrand.set(stem, []);
    byBrand.get(stem).push({ id, name, size, stock });
  }
  let pegReady = 0, noPeg = 0;
  const noPegList = [];
  for (const [stem, items] of byBrand) {
    if (items.some(i => i.size === 180)) pegReady++;
    else { noPeg++; noPegList.push(items.map(i => i.name).join(' / ')); }
  }
  console.log('brands with 180ML SKU (pegs can drain):', pegReady);
  console.log('brands WITHOUT 180ML SKU:', noPeg);
  noPegList.forEach(n => console.log('  ', n));

  console.log('\n=== size grid check (non-90/180/375/750/2L/500/650/330) ===');
  for (const r of q('SELECT name, bottle_size_ml FROM inventory_items WHERE is_liquor=1 AND bottle_size_ml NOT IN (90,180,375,500,650,330,750,2000)')) console.log('  ', r.join(' | '));

  console.log('\n=== menu items pointing at missing/dead inventory ===');
  for (const r of q(`SELECT m.name FROM menu_items m LEFT JOIN inventory_items i ON m.inventory_item_id=i.id
    WHERE m.inventory_item_id IS NOT NULL AND i.id IS NULL`)) console.log('  ', r.join(' | '));

  d.close();
})();
