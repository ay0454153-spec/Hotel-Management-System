// Menu-duplicate audit: same inventory SKU linked to multiple VISIBLE menu rows,
// plus same-normalized-name menu rows. Sales history per row decides keep vs delist.
const fs = require('fs');
const initSqlJs = require('sql.js');
const DBP = 'C:/Users/sachR/Downloads/hotelbardost-backup-1796041897365.db';

const STOP = new Set(['the','a','an','of','and','super','premium','deluxe','xxx','xx','vatted','blended','pure','grain','fine','rare','very','old','pet','can','bottle','bottles','glass','flavoured','flavor','ml']);
const stem = s => String(s||'').toLowerCase().replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim()
  .split(' ').filter(t => t && !STOP.has(t) && !/^\d+$/.test(t)).join(' ');
const sizeTok = s => { const m = String(s||'').match(/(\d{1,3})\s*m?l/i); return m ? +m[1] : null; };

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DBP));
  const all = (q, p = []) => { const s = db.prepare(q); s.bind(p); const r = []; while (s.step()) r.push(s.getAsObject()); s.free(); return r; };
  console.log('menu_items cols:', all(`PRAGMA table_info(menu_items)`).map(c=>c.name).join(','));

  const menus = all(`SELECT m.id,m.name,m.price,m.is_available,m.category,m.inventory_item_id,
      i.name inv_name,i.bottle_size_ml,i.scm_item_code
    FROM menu_items m LEFT JOIN inventory_items i ON i.id=m.inventory_item_id
    ORDER BY m.inventory_item_id, m.id`);

  // sales per menu row
  const salesCol = all(`SELECT name FROM sqlite_master WHERE type='table' AND name IN ('order_items','bill_items')`).map(r=>r.name);
  let salesMap = {};
  for (const t of salesCol) {
    try { all(`SELECT menu_item_id mid, COUNT(*) n, SUM(quantity) q FROM ${t} GROUP BY menu_item_id`).forEach(r => { salesMap[r.mid] = (salesMap[r.mid]||0) + (r.q||r.n); }); }
    catch(e){ /* col may differ */ }
  }

  // group by inventory link
  const byInv = {};
  menus.filter(m=>m.inventory_item_id).forEach(m => (byInv[m.inventory_item_id]=byInv[m.inventory_item_id]||[]).push(m));
  console.log('\n=== INVENTORY SKUs WITH >1 MENU ROW (visible rows bolded by avail=1) ===');
  let groups=0, visGroups=0;
  for (const [inv, ms] of Object.entries(byInv)) {
    if (ms.length < 2) continue;
    groups++;
    const vis = ms.filter(m=>m.is_available);
    if (vis.length > 1) visGroups++;
    console.log(`\nSKU ${inv} ${ms[0].inv_name} [${ms[0].scm_item_code||'no-scm'}] — ${ms.length} menu rows, ${vis.length} visible`);
    ms.forEach(m => console.log(`   menu ${m.id} | ${m.name} | ₹${m.price} | avail=${m.is_available} | sold=${salesMap[m.id]||0}`));
  }
  console.log(`\nTOTAL: ${groups} SKUs have multiple menu rows; ${visGroups} have >1 VISIBLE row`);

  // same stem+size across DIFFERENT inventory links (cross-SKU name dups)
  const byKey = {};
  menus.filter(m=>m.is_available).forEach(m => {
    const k = stem(m.name)+'|'+(sizeTok(m.name)||'?');
    (byKey[k]=byKey[k]||[]).push(m);
  });
  console.log('\n=== VISIBLE MENU ROWS WITH SAME stem+size (different rows) ===');
  for (const [k, ms] of Object.entries(byKey)) {
    if (ms.length < 2) continue;
    console.log(`\n${k}:`);
    ms.forEach(m => console.log(`   menu ${m.id} | ${m.name} | ₹${m.price} | inv=${m.inventory_item_id} (${m.inv_name||'—'}) | sold=${salesMap[m.id]||0}`));
  }
})();
