// Apply Hotel Vishwa handwritten rate card to the live client DB.
// Column 1 on the card = 180ml price, column 2 (with "=") = 90ml price
// (confirmed by krishiraj card: IB 180=280 / 90=150). Beer col1 = 650ml,
// col2 = 500ml. Items not already on the menu are added under the matching
// category with a brand-level 750ml inventory row (mirrors existing rows).
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-vishwa', 'hotel-vishwa.db');
const BACKUP_DIR = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-vishwa', 'backups');

// name -> { sizeMl: price }   for EXISTING menu_items
const UPDATE = {
  'Sula 180ml': { 180: 90 },
  'Royal Stag 180ml': { 180: 320 }, 'Royal Stag 90ml': { 90: 170 },
  'Royal Challenge 180ml': { 180: 330 }, 'Royal Challenge 90ml': { 90: 170 },
  'Imperial Blue 180ml': { 180: 280 }, 'Imperial Blue 90ml': { 90: 150 },
  "McDowell's No.1 Whisky 180ml": { 180: 280 }, "McDowell's No.1 Whisky 90ml": { 90: 150 },
  "McDowell's Celebration Rum 180ml": { 180: 270 },          // card: "No 1 Rum"
  'Blenders Pride 180ml': { 180: 500 },
  'Signature Premier 180ml': { 180: 500 },
  'Old Monk 180ml': { 180: 280 },
  'Smirnoff 180ml': { 180: 560 },                            // card: "Simson of" -> Smirnoff
  'Magic Moments 180ml': { 180: 350 },                       // card: "M. Moment"
  'Rockford Reserve 180ml': { 180: 550 },                    // card: Rockford Classic 500 / Reserve 550
  'Bacardi 180ml': { 180: 340 },                             // card: "Black Bacardi"
  'Kingfisher Strong 650ml': { 650: 250 }, 'Kingfisher Strong 500ml': { 500: 250 },
  'Tuborg Strong 650ml': { 650: 250 }, 'Tuborg Strong 500ml': { 500: 250 },
  'Budweiser Magnum 650ml': { 650: 300 }, 'Budweiser Magnum 500ml': { 500: 250 },
  'Carlsberg 650ml': { 650: 300 }, 'Carlsberg 500ml': { 500: 250 },
};

// brand -> { cat, items: [[sizeMl, price]] }  for NEW rows (not on menu)
const ADD = {
  'Royal Green':       { cat: 'Whisky', items: [[180, 330]] },
  'Grand Master':      { cat: 'Whisky', items: [[180, 400]] },
  'Black & White':     { cat: 'Whisky', items: [[180, 900]] },
  'Black Dog':         { cat: 'Whisky', items: [[180, 900]] },
  'Black Dog Reserve': { cat: 'Whisky', items: [[180, 1100]] },
  'Rockford Classic':  { cat: 'Whisky', items: [[180, 500]] },
  'Old Smith Gold':    { cat: 'Whisky', items: [[180, 400]] },
  'Old Smith Black':   { cat: 'Whisky', items: [[180, 500]] },
  'Ballantine':        { cat: 'Whisky', items: [[180, 800]] },
  'VAT 69':            { cat: 'Whisky', items: [[180, 600]] },
  'Classic Gold':      { cat: 'Whisky', items: [[180, 230]] },
  'Livad Sword':       { cat: 'Whisky', items: [[180, 230]] },   // name unclear on card
  'DSP Black':         { cat: 'Whisky', items: [[180, 260]] },
  'Master Dil':        { cat: 'Whisky', items: [[180, 220]] },   // name unclear on card
  'Madera Rum':        { cat: 'Rum',    items: [[180, 220]] },   // card: "Mad. Rum"
  'Breezer':           { cat: 'Beer',   items: [[275, 200]], bottleMl: 275 },
};

(async () => {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  fs.copyFileSync(DB, path.join(BACKUP_DIR, 'pre-ratecard-' + new Date().toISOString().replace(/[:.]/g, '-') + '.db'));

  const SQL = await initSqlJs({ locateFile: f => path.join('node_modules/sql.js/dist', f) });
  const db = new SQL.Database(fs.readFileSync(DB));
  const q = (s, a = []) => { const st = db.prepare(s); st.bind(a); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o; };
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const catId = Object.fromEntries(q('SELECT id, name FROM categories').map(r => [r.name, r.id]));

  let updated = 0, added = 0;
  for (const [name, prices] of Object.entries(UPDATE)) {
    const [sizeMl, price] = Object.entries(prices).map(([k, v]) => [+k, v])[0];
    const hit = q('SELECT id, price FROM menu_items WHERE name = ?', [name]);
    if (!hit.length) { console.log('MISS  ' + name); continue; }
    db.run('UPDATE menu_items SET price = ? WHERE id = ?', [price, hit[0].id]);
    console.log(`SET   ${name} = ${price} (was ${hit[0].price})`);
    updated++;
  }

  for (const [brand, spec] of Object.entries(ADD)) {
    let inv = q('SELECT id FROM inventory_items WHERE name = ?', [brand]);
    let invId;
    if (inv.length) { invId = inv[0].id; }
    else {
      db.run(`INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit,
              min_stock_level, cost_per_unit, is_liquor, bottle_size_ml, commission_type, commission_value,
              counter_auto, created_at, updated_at)
              VALUES (?,?,0,0,0,'bottles',2,0,1,?,'fixed',0,0,?,?)`,
        [brand, spec.cat, spec.bottleMl || 750, now, now]);
      invId = q('SELECT last_insert_rowid() id')[0].id;
    }
    for (const [sizeMl, price] of spec.items) {
      const mname = `${brand} ${sizeMl}ml`;
      const ex = q('SELECT id FROM menu_items WHERE name = ?', [mname]);
      if (ex.length) { db.run('UPDATE menu_items SET price=? WHERE id=?', [price, ex[0].id]); console.log(`SET   ${mname} = ${price}`); updated++; continue; }
      db.run(`INSERT INTO menu_items (category_id, name, price, is_available, inventory_item_id, peg_size_ml, category, is_liquor, created_at)
              VALUES (?,?,?,1,?,?,?,1,?)`,
        [catId[spec.cat], mname, price, invId, sizeMl, spec.cat, now]);
      console.log(`ADD   ${mname} = ${price} [${spec.cat}]`);
      added++;
    }
  }

  fs.writeFileSync(DB, Buffer.from(db.export()));
  console.log(`done: ${updated} updated, ${added} added`);
})();
