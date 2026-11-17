// scripts/_fix_res_kingfisher.js — split Blender Pride Res off inv 599 + add Kingfisher Mild 500.
const fs = require('fs');
const init = require('sql.js');
const DB = 'C:/Users/sachR/Downloads/hotelbardost-backup-1794905287062-stocked.db';
const STAMP = '2026-11-16 23:59:59';
const NOTE = 'Physical count 16-Nov-2026 (bar stock CSV)';

init().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB));
  const run = (s, p) => { const st = db.prepare(s); if (p) st.bind(p); st.step(); st.free(); };
  const all = (s, p) => { const st = db.prepare(s); if (p) st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o; };
  const one = (s, p) => all(s, p)[0] || null;

  db.run('BEGIN IMMEDIATE');
  try {
    let invSeq = one('SELECT MAX(id) m FROM inventory_items').m + 1;
    let menuSeq = one('SELECT MAX(id) m FROM menu_items').m + 1;
    let regSeq = one('SELECT MAX(id) m FROM daily_register_items').m + 1;
    let sortSeq = one('SELECT MAX(sort_order) m FROM daily_register_items').m + 1;

    // --- 1. inv 599: 7 -> 4 (3 Res bottles move to new item) ---
    const cur = one('SELECT store_stock,counter_stock FROM inventory_items WHERE id=599');
    const newCounter = 4, newStore = cur.store_stock; // all 7 were counter
    run('UPDATE inventory_items SET counter_stock=?, current_stock=?+? WHERE id=599', [newCounter, newStore, newCounter]);
    // fix its stamped pool movement 7 -> 4
    const m599 = one(`SELECT id,reason,quantity FROM stock_movements WHERE inventory_item_id=599 AND created_at=? AND movement_type='adjustment' ORDER BY id DESC LIMIT 1`, [STAMP]);
    if (m599 && Math.abs(m599.quantity - 7) < 0.001) {
      run('UPDATE stock_movements SET quantity=4, notes=? WHERE id=?', [NOTE + ' — Res split out to inv ' + invSeq, m599.id]);
      console.log('inv 599: counter 7 -> 4, movement', m599.id, 'qty -> 4');
    } else {
      console.log('WARN: inv 599 stamped movement not found/qty!=7:', JSON.stringify(m599));
    }

    // --- 2. new item: Blender Pride Res 180ml (IMFL, spirits/im) ---
    const proto = one(`SELECT excise_class,origin,unit,purchase_unit,consumption_unit,conversion_qty FROM inventory_items WHERE id=599`);
    const resId = invSeq++;
    run(`INSERT INTO inventory_items (id,name,category,current_stock,store_stock,counter_stock,unit,min_stock_level,cost_per_unit,is_liquor,bottle_size_ml,created_at,updated_at,excise_class,origin,mrp,purchase_unit,consumption_unit,conversion_qty)
      VALUES (?,?,?,?,?,?,?,0,0,1,?,?,?,?,?,NULL,?,?,?)`,
      [resId, 'Blenders Pride Reserve Collection 180ml', 'IMFL', 3, 0, 3, proto.unit || 'bottles', 180, STAMP, STAMP, proto.excise_class, proto.origin, proto.purchase_unit || 'bottles', proto.consumption_unit || 'bottles', proto.conversion_qty || 1]);
    const resMid = menuSeq++;
    run(`INSERT INTO menu_items (id,category_id,name,price,is_available,inventory_item_id,peg_size_ml,created_at,category,is_liquor,recipe_exempt,track_stock)
      VALUES (?,38,'Blender Pride Res 180ml',0,1,?,180,?, 'IMFL',1,0,1)`, [resMid, resId, STAMP]);
    run(`INSERT INTO daily_register_items (id,inventory_item_id,sort_order,active,created_at,created_by) VALUES (?,?,?,1,?,1)`, [regSeq++, resId, sortSeq++, STAMP]);
    run(`INSERT INTO stock_movements (inventory_item_id,movement_type,quantity,reference_type,notes,created_at,created_by,reason)
      VALUES (?,?,?,?,?,?,?,?)`, [resId, 'adjustment', 3, 'adjustment', NOTE, STAMP, 1, 'stock_set_tp']);
    console.log(`created inv ${resId} Blender Pride Res 180ml — counter 3 TP, menu ${resMid}`);

    // --- 3. new item: Kingfisher Mild 500ml can (Mild Laqour, 0 stock) ---
    const protoM = one(`SELECT excise_class,origin,unit,purchase_unit,consumption_unit,conversion_qty FROM inventory_items WHERE is_liquor=1 AND category='Mild Laqour' ORDER BY id DESC LIMIT 1`) || {};
    const kfId = invSeq++;
    run(`INSERT INTO inventory_items (id,name,category,current_stock,store_stock,counter_stock,unit,min_stock_level,cost_per_unit,is_liquor,bottle_size_ml,created_at,updated_at,excise_class,origin,mrp,purchase_unit,consumption_unit,conversion_qty)
      VALUES (?,?,?,?,?,?,?,0,0,1,?,?,?,?,?,NULL,?,?,?)`,
      [kfId, 'Kingfisher Premium Mild Beer 500ml', 'Mild Laqour', 0, 0, 0, protoM.unit || 'bottles', 500, STAMP, STAMP, protoM.excise_class || 'mild', protoM.origin || 'im', protoM.purchase_unit || 'bottles', protoM.consumption_unit || 'bottles', protoM.conversion_qty || 1]);
    const kfMid = menuSeq++;
    run(`INSERT INTO menu_items (id,category_id,name,price,is_available,inventory_item_id,peg_size_ml,created_at,category,is_liquor,recipe_exempt,track_stock)
      VALUES (?,42,'Kingfisher Mild 500ml can',0,1,?,500,?, 'Mild Laqour',1,0,1)`, [kfMid, kfId, STAMP]);
    run(`INSERT INTO daily_register_items (id,inventory_item_id,sort_order,active,created_at,created_by) VALUES (?,?,?,1,?,1)`, [regSeq++, kfId, sortSeq++, STAMP]);
    console.log(`created inv ${kfId} Kingfisher Mild 500ml — 0 stock, menu ${kfMid}`);

    db.run('COMMIT');
    fs.writeFileSync(DB, db.export());
    console.log('Wrote', DB);
  } catch (e) { try { db.run('ROLLBACK'); } catch (_) {} throw e; }
}).catch(e => { console.error('FATAL', e); process.exit(1); });
