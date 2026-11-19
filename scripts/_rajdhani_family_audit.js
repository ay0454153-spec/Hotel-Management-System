// Full per-family audit for Rajdhani ready DB: every liquor family, its bottle
// SKUs (size/stock/price), peg-eligibility, and pegs that would be generated.
// Audit only.
const fs = require('fs');
const initSqlJs = require('sql.js');
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

(async () => {
  const S = await initSqlJs();
  const d = new S.Database(fs.readFileSync('C:/Users/sachR/Downloads/HotelRajdhani_Ready_19Nov2026.db'));
  const q = s => { const r = d.exec(s); return r.length ? r[0].values : []; };

  const inv = q(`SELECT i.id, i.name, i.bottle_size_ml, i.category, i.is_liquor,
    i.current_stock, i.mrp,
    (SELECT price FROM menu_items m WHERE m.inventory_item_id=i.id AND m.peg_size_ml IS NULL LIMIT 1) AS menu_price,
    (SELECT COUNT(*) FROM menu_items m WHERE m.inventory_item_id=i.id) AS menu_rows
    FROM inventory_items i ORDER BY i.is_liquor DESC, i.category, i.name`);

  const families = new Map();
  for (const [id, name, size, cat, liquor, stock, mrp, price, menuRows] of inv) {
    if (!liquor) continue;
    const stem = String(name).replace(/\s*\d+\s*(ml|ltr)\s*$/i, '').trim();
    if (!families.has(stem)) families.set(stem, { cat, items: [] });
    families.get(stem).items.push({ id, name, size, stock, mrp, price, menuRows });
  }

  const PEG_SIZES = [30, 60, 90];
  let fams = 0, pegFams = 0, pegRows = 0;
  const issues = [];

  for (const [stem, f] of families) {
    fams++;
    const sorted = f.items.slice().sort((a, b) => (a.size || 0) - (b.size || 0));
    const src180 = f.items.find(i => i.size === 180);
    const anySmall = f.items.filter(i => i.size && i.size <= 375);
    const src = src180 || anySmall[0];
    const stockTotal = f.items.reduce((n, i) => n + (i.stock || 0), 0);
    const noPrice = f.items.filter(i => !i.price);
    const pegsPossible = src && src.size >= 90;

    if (pegsPossible) { pegFams++; pegRows += PEG_SIZES.filter(p => p < src.size).length; }

    console.log(`${stem} [${f.cat}] stock=${stockTotal}`);
    for (const i of sorted) {
      const flag = [i.size ? '' : '!NO-SIZE', i.menuRows ? '' : '!NO-MENU', i.price ? '' : '!₹0'].filter(Boolean).join(' ');
      console.log(`   ${String(i.size || '-').padEnd(5)} btl | stk ${String(i.stock).padStart(5)} | MRP ${i.mrp ?? '-'} | menu ₹${i.price ?? '-'} ${flag}`);
    }
    if (pegsPossible) {
      const pr = src.price || 0;
      const pegs = PEG_SIZES.filter(p => p < src.size).map(p => `${p}ml~₹${Math.round(pr * p / src.size)}`);
      console.log(`   PEGS from ${src.name} @₹${pr}: ${pegs.join(' ')}`);
    } else {
      console.log(`   PEGS: none (no bottle >=90ml)`);
    }
    if (noPrice.length) issues.push(`${stem}: ${noPrice.length} zero-price SKUs`);
  }

  console.log('\n=== SUMMARY ===');
  console.log('liquor families:', fams, '| peg-eligible:', pegFams, '| peg rows to create:', pegRows);
  console.log('issues:'); issues.forEach(i => console.log(' ', i));

  // categories distribution for POS grouping check
  console.log('\ncategory->families:');
  const byCat = {};
  for (const [stem, f] of families) { (byCat[f.cat] = byCat[f.cat] || []).push(stem); }
  for (const [c, l] of Object.entries(byCat)) console.log(`  ${c}: ${l.length}`);
  d.close();
})();
