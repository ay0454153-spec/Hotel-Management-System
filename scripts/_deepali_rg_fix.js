// Fix Royal Green Pet-named pours → their Pet SKU (inv649).
// Rows 927/928/929 are named "...ml Pet" but drain inv229 (non-Pet).
// Run ONLY while HotelBarDost is closed.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('../node_modules/sql.js');

const DRY = process.argv.includes('--dry');
const DB = path.join(process.env.APPDATA, 'samindra/clients/hotel-deepali/samindra.db');
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
function q(db, sql, params = []) {
  const st = db.prepare(sql); st.bind(params);
  const rows = [];
  while (st.step()) rows.push(st.getAsObject());
  st.free(); return rows;
}

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(new Uint8Array(fs.readFileSync(DB)));
  const fixed = [];
  for (const id of [927, 928, 929]) {
    const r = q(db, 'SELECT name, inventory_item_id inv FROM menu_items WHERE id=?', [id])[0];
    if (!r) continue;
    if (r.inv !== 649) {
      db.run('UPDATE menu_items SET inventory_item_id=649 WHERE id=?', [id]);
      fixed.push(`#${id} "${r.name}" inv ${r.inv} → 649`);
    } else fixed.push(`#${id} already on 649`);
  }
  // verify: full Royal Green ladder now
  console.log('=== APPLIED ==='); fixed.forEach(x => console.log('FIXED:', x));
  console.log('=== Royal Green rows now ===');
  q(db, `SELECT m.id,m.name,m.peg_size_ml peg,ii.display_name disp FROM menu_items m
         LEFT JOIN inventory_items ii ON ii.id=m.inventory_item_id
         WHERE m.name LIKE 'Royal Green%' AND m.is_available=1 ORDER BY m.id`)
    .forEach(r => console.log(`   #${r.id} "${r.name}" peg:${r.peg} → ${r.disp}`));

  if (!DRY) {
    const bak = DB.replace(/\.db$/, `.pre-rg-fix-${stamp}.bak`);
    fs.copyFileSync(DB, bak);
    fs.writeFileSync(DB, Buffer.from(db.export()));
    console.log(`backup: ${bak}\nDB written.`);
  } else console.log('--dry: nothing written.');
  db.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
