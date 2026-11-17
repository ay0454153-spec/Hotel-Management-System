// scripts/_apply_deepali_stock.js — load 16-Nov physical bar count into Deepali backup DB.
// Input : C:\Users\sachR\Downloads\hotelbardost-backup-1794905287062.db  (untouched)
// Output: C:\Users\sachR\Downloads\hotelbardost-backup-1794905287062-stocked.db
const fs = require('fs');
const path = require('path');
const init = require('sql.js');

const IN_DB = 'C:\\Users\\sachR\\Downloads\\hotelbardost-backup-1794905287062.db';
const OUT_DB = 'C:\\Users\\sachR\\Downloads\\hotelbardost-backup-1794905287062-stocked.db';
const MATCH = require('./_match_deepali_csv2_out.json');
const STAMP = '2026-11-16 23:59:59';
const NOTE = 'Physical count 16-Nov-2026 (bar stock CSV)';

// row-index -> invId | 'create'. Resolves multi/unmatched.
const OVERRIDES = {
  21: 'create',   // Bullet Strong 500ml
  84: 660,        // Madera Red 375 -> Sula Madera RW (canonical)
  97: 'create',   // Oaksmith Red 180ml Pet
  105: 'create',  // Romanov Orange 180ml
  137: 660,       // Madera Red375ml (zero) -> 660
  154: 'create',  // Sahyadri Gold 180ml
  155: 'create',  // Brown Man 180ml
  156: 'create',  // Orange City 180ml
  157: 'create',  // Orange City Jamun 180ml
};

const CAT_ID = { 'IMFL': 38, 'MML': 39, 'Wines': 40, 'Fermated Laqours': 41, 'Mild Laqour': 42 };

init().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(IN_DB));
  const run = (s, p) => { const st = db.prepare(s); if (p) st.bind(p); st.step(); st.free(); };
  const all = (s, p) => { const st = db.prepare(s); if (p) st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o; };
  const one = (s, p) => all(s, p)[0] || null;

  db.run('BEGIN IMMEDIATE');
  try {
    // ---------- 1. resolve rows -> inv targets ----------
    const targets = new Map(); // invId -> {tpC,tpG,ntpC,ntpG,adjMl,sizeMl,brands[],rowIdx[]}
    const creates = [];        // {brand,category,sizeMl,csv fields}
    MATCH.rows.forEach((r, i) => {
      let invId = null;
      if (OVERRIDES[i] !== undefined) {
        if (OVERRIDES[i] === 'create') { creates.push({ ...r, rowIdx: i }); return; }
        invId = OVERRIDES[i];
      } else if (r.invIds.length === 1) {
        invId = r.invIds[0];
      } else {
        throw new Error(`row ${i} "${r.brand}" unresolved: ${JSON.stringify(r.invIds)}`);
      }
      if (!targets.has(invId)) targets.set(invId, { tpC: 0, tpG: 0, ntpC: 0, ntpG: 0, adjMl: 0, sizeMl: r.sizeMl, brands: [] });
      const t = targets.get(invId);
      t.tpC += r.tpC; t.tpG += r.tpG; t.ntpC += r.ntpC; t.ntpG += r.ntpG;
      t.adjMl += r.adj;
      t.brands.push(r.brand);
    });

    // ---------- 2. create missing items ----------
    const nextId = (t) => (one(`SELECT MAX(id) m FROM ${t}`)?.m || 0) + 1;
    let invSeq = nextId('inventory_items');
    let menuSeq = nextId('menu_items');
    let regSeq = nextId('daily_register_items');
    const regSort = (one('SELECT MAX(sort_order) m FROM daily_register_items')?.m || 0) + 1;

    // modal unit/excise fields per category (copy from sibling)
    const catProto = {};
    for (const cat of Object.keys(CAT_ID)) {
      catProto[cat] = one(`SELECT excise_class, origin, unit, purchase_unit, consumption_unit, conversion_qty
        FROM inventory_items WHERE is_liquor=1 AND category=? ORDER BY id DESC LIMIT 1`, [cat]) || {};
    }

    const created = [];
    for (const c of creates) {
      const p = catProto[c.category] || {};
      const id = invSeq++;
      run(`INSERT INTO inventory_items
        (id,name,category,current_stock,store_stock,counter_stock,unit,min_stock_level,cost_per_unit,
         is_liquor,bottle_size_ml,created_at,updated_at,excise_class,origin,mrp,
         purchase_unit,consumption_unit,conversion_qty)
        VALUES (?,?,?,0,0,0,?,0,0,1,?,?,?,?,?,?,?,?,?)`,
        [id, c.brand, c.category, p.unit || 'bottles', c.sizeMl, STAMP, STAMP,
         p.excise_class || null, p.origin || null, null,
         p.purchase_unit || 'bottles', p.consumption_unit || 'bottles', p.conversion_qty || 1]);
      const mid = menuSeq++;
      run(`INSERT INTO menu_items
        (id,category_id,name,price,is_available,inventory_item_id,peg_size_ml,created_at,category,is_liquor,recipe_exempt,track_stock)
        VALUES (?,?,?,0,1,?,?,?,?,1,0,1)`,
        [mid, CAT_ID[c.category] || null, c.brand, id, c.sizeMl, STAMP, c.category]);
      run(`INSERT INTO daily_register_items (id,inventory_item_id,sort_order,active,created_at,created_by)
        VALUES (?,?,?,1,?,1)`, [regSeq++, id, regSort + created.length, STAMP]);
      created.push({ id, menuId: mid, brand: c.brand, category: c.category });
      // add to targets as a new inv
      targets.set(id, { tpC: c.tpC, tpG: c.tpG, ntpC: c.ntpC, ntpG: c.ntpG, adjMl: c.adj, sizeMl: c.sizeMl, brands: [c.brand + ' (NEW)'] });
    }

    // ---------- 3. stock buckets + pool movements ----------
    const movRows = [];
    const applied = [];
    for (const [invId, t] of targets) {
      const looseBtl = t.sizeMl ? (t.adjMl / t.sizeMl) : 0;
      const counter = t.tpC + t.ntpC + looseBtl;
      const store = t.tpG + t.ntpG;
      const phys = counter + store;
      const tp = t.tpC + t.tpG + looseBtl;
      const ntp = t.ntpC + t.ntpG;
      run('UPDATE inventory_items SET store_stock=?, counter_stock=?, current_stock=?, updated_at=? WHERE id=?',
        [store, counter, phys, STAMP, invId]);
      if (phys <= 0) { applied.push({ invId, phys: 0 }); continue; }
      const ins = (qty, reason) => {
        run(`INSERT INTO stock_movements
          (inventory_item_id,movement_type,quantity,reference_type,notes,created_at,created_by,reason)
          VALUES (?,?,?,?,?,?,?,?)`,
          [invId, 'adjustment', qty, 'adjustment', NOTE, STAMP, 1, reason]);
        movRows.push([invId, qty, reason]);
      };
      if (ntp > 0 && tp > 0) { ins(ntp, 'stock_set_ntp'); ins(phys, 'stock_set'); }
      else if (ntp > 0) ins(phys, 'stock_set_ntp');
      else ins(phys, 'stock_set_tp');
      applied.push({ invId, phys: +phys.toFixed(4), tp: +tp.toFixed(4), ntp: +ntp.toFixed(4), store: +store.toFixed(4), counter: +counter.toFixed(4) });
    }

    // ---------- 4. clamp non-liquor negatives ----------
    const negs = all('SELECT id,name,store_stock,counter_stock FROM inventory_items WHERE is_liquor=0 AND (store_stock<0 OR counter_stock<0)');
    for (const n of negs) {
      const removed = Math.abs((+n.store_stock || 0) + (+n.counter_stock || 0));
      run('UPDATE inventory_items SET store_stock=MAX(store_stock,0), counter_stock=MAX(counter_stock,0), current_stock=MAX(store_stock,0)+MAX(counter_stock,0), updated_at=? WHERE id=?', [STAMP, n.id]);
      run(`INSERT INTO stock_movements (inventory_item_id,movement_type,quantity,reference_type,notes,created_at,created_by,reason)
        VALUES (?,?,?,?,?,?,?,?)`, [n.id, 'adjustment', removed, 'adjustment', NOTE + ' — negative clamp', STAMP, 1, 'stock_zero_reset']);
    }

    db.run('COMMIT');
    fs.writeFileSync(OUT_DB, db.export());

    const out = { created, applied, movCount: movRows.length, clamped: negs.map(n => n.name), targets: targets.size };
    fs.writeFileSync(path.join(__dirname, '_apply_deepali_stock_out.json'), JSON.stringify(out, null, 2));
    console.log(`targets=${targets.size} created=${created.length} movements=${movRows.length} nonLiquorClamped=${negs.length}`);
    console.log('NEW ITEMS:'); created.forEach(c => console.log(`  inv ${c.id} / menu ${c.menuId} — ${c.brand} [${c.category}]`));
    console.log('Wrote', OUT_DB);
  } catch (e) {
    try { db.run('ROLLBACK'); } catch (_) {}
    throw e;
  }
}).catch(e => { console.error('FATAL', e); process.exit(1); });
