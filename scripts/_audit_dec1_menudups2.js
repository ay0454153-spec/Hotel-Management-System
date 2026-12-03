// Real menu duplicates = same inventory SKU + same peg/bottle size listed twice.
const fs = require('fs');
const initSqlJs = require('sql.js');
const DBP = 'C:/Users/sachR/Downloads/hotelbardost-backup-1796041897365.db';
(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DBP));
  const all = (q, p = []) => { const s = db.prepare(q); s.bind(p); const r = []; while (s.step()) r.push(s.getAsObject()); s.free(); return r; };

  const menus = all(`SELECT m.id,m.name,m.price,m.is_available,m.inventory_item_id,i.name inv_name,i.scm_item_code,i.bottle_size_ml
    FROM menu_items m LEFT JOIN inventory_items i ON i.id=m.inventory_item_id WHERE m.inventory_item_id IS NOT NULL ORDER BY m.inventory_item_id,m.id`);
  const sales = {};
  for (const t of ['order_items','bill_items']) {
    try { all(`SELECT menu_item_id mid, SUM(quantity) q FROM ${t} GROUP BY menu_item_id`).forEach(r=>{sales[r.mid]=(sales[r.mid]||0)+(r.q||0)}) } catch(e){}
  }
  const peg = (name, invSize) => {
    const m = String(name).match(/(\d{1,3})\s*m?l\b/i);
    if (m) return +m[1];
    // no size token → treat as bottle size if equals invSize else 'other'
    return 'nosize';
  };
  const byInv = {};
  menus.forEach(m => (byInv[m.inventory_item_id]=byInv[m.inventory_item_id]||[]).push(m));

  const out = [];
  for (const [inv, ms] of Object.entries(byInv)) {
    const byPeg = {};
    ms.forEach(m => (byPeg[peg(m.name)] = byPeg[peg(m.name)]||[]).push(m));
    const dups = Object.entries(byPeg).filter(([,v])=>v.length>1);
    if (!dups.length) continue;
    out.push({ inv: +inv, inv_name: ms[0].inv_name, scm: ms[0].scm_item_code, dups: dups.map(([pegSize, rows]) => ({
      peg_ml: pegSize,
      rows: rows.map(r => ({ id: r.id, name: r.name, price: r.price, avail: r.is_available, sold: sales[r.id]||0 }))
    }))});
  }
  console.log('SKUs with same-size menu duplicates:', out.length);
  let visPairs = 0;
  for (const g of out) {
    const bad = g.dups.filter(d => d.rows.filter(r=>r.avail).length > 1);
    if (!bad.length) continue;
    visPairs++;
    console.log(`\nSKU ${g.inv} ${g.inv_name} [${g.scm||'no-scm'}]`);
    for (const d of g.dups) {
      console.log(`  peg ${d.peg_ml}ml:`);
      d.rows.forEach(r => console.log(`    menu ${r.id} | ${r.name} | ₹${r.price} | avail=${r.avail} | sold=${r.sold}`));
    }
  }
  console.log(`\nSKUs with >1 VISIBLE row for same size: ${visPairs}`);
  fs.writeFileSync('scripts/_audit_dec1_menudups_out.json', JSON.stringify(out, null, 2));
})();
