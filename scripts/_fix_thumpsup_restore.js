// Restore Cd Thumpsup stock on the fixed DB — beverages wrongly swept by the
// uncounted-liquor zeroing (de-liquored after zero). Keeps is_liquor=0/Beverages.
const fs = require('fs');
const initSqlJs = require('sql.js');
const DST = 'C:\\Users\\sachR\\Downloads\\hotelbardost-backup_16-11-fixed.db';
const STAMP = '2026-11-16 23:59:59';

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DST));
  const restore = [
    { id: 203, store: 7, counter: 0 },  // Cd Thumpsup 750
    { id: 204, store: 56, counter: 7 }, // Cd Thumpsup 250
  ];
  db.run('BEGIN');
  const uid = (db.exec('SELECT id FROM users ORDER BY id LIMIT 1')[0].values[0] || [1])[0];
  const ins = db.prepare(`INSERT INTO stock_movements
    (inventory_item_id, movement_type, quantity, reference_type, reference_id, reason, notes, created_by, created_at)
    VALUES (?, 'adjustment', ?, 'opening_count', NULL, 'stock_set', 'Beverage stock kept — not part of liquor count', ?, ?)`);
  for (const r of restore) {
    db.run(`UPDATE inventory_items SET store_stock=?, counter_stock=?, current_stock=?, is_liquor=0, category='Beverages', updated_at=datetime('now','localtime') WHERE id=?`,
      [r.store, r.counter, r.store + r.counter, r.id]);
    ins.run([r.id, r.store + r.counter, uid, STAMP]);
  }
  ins.free();
  db.run('COMMIT');
  const chk = db.exec(`SELECT id,name,is_liquor,category,store_stock,counter_stock,current_stock FROM inventory_items WHERE id IN (203,204)`);
  console.log(JSON.stringify(chk[0].values));
  fs.writeFileSync(DST, Buffer.from(db.export()));
  console.log('wrote', DST);
})().catch(e => { console.error(e); process.exit(1); });
