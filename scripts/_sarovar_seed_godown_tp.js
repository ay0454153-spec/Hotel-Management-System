// Seed sarovar godown TP stock from godown_received_2026-10-29.csv.
// 4 TP invoices (Anmol Spirits x3, Kapil Alcotech x1), 13 lines, all beer.
// Creates: missing suppliers, missing beer SKUs, purchases (confirmed,
// excise_exempt=0), purchase_items, 'in' stock_movements (reason='purchase',
// reference_type='purchase' -> TP pool), store_stock += qty.
// Run ONLY with the app closed.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const DBP = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const BAK = DBP + `.pre-godown-tp-${ts}.bak`;

const RECV = '2026-10-29';
const MOV_TS = '2026-10-29 12:00:00';
const OWNER = 1;

// [invName or NEW:name, qtyBottles, ratePerCase, lineAmount, qtyCases, bpc, batch, mrp]
const INVOICES = [
  { inv: '10607', tp: '10607', supplier: 'Anmol Spirits', vehicle: 'MH21BH 7396', disc: 0, declTotal: 148477, note: 'MRP 260 confirmed by owner (cut off on scan). Declared invoice total 148477.', lines: [
    ['Carlsberg Elephant 650', 600, 2881.22, 144061, 50, 12, '861 OCT-26', 260],
  ]},
  { inv: '10606', tp: '10606', supplier: 'Anmol Spirits', vehicle: 'MH21BH 7396', disc: 17000, declTotal: 129607, note: 'Scheme discount 17000 (100 x 170) at invoice level. Declared invoice total 129607.', lines: [
    ['Carlsberg Elephant 650', 600, 2881.22, 144061, 50, 12, '861 OCT-26', 260],
  ]},
  { inv: '10621', tp: '10621', supplier: 'Anmol Spirits', vehicle: 'MH20 D? 3357', disc: 6000, declTotal: 168438, note: 'Scheme discount 6000 (150 x 40) at invoice level. Declared invoice total 168438. Vehicle number one letter unclear on scan.', lines: [
    ['Tuborg Strong 650', 900, 2271.73, 170380, 75, 12, '557 Oct-26', 205],
  ]},
  { inv: '23089', tp: '23074', supplier: 'Kapil Alcotech LLP', vehicle: 'MH20 GC 3995', disc: 0, declTotal: 582211, note: 'Declared invoice total 582211.', lines: [
    ['Budweiser Magnum 650', 1620, 2881.23, 388966, 135, 12, '689 OCT-2026', 260],
    ['Budweiser Magnum 500', 360, 4432.67, 66490, 15, 24, '1135 Oct-2026', 200],
    ['Budweiser Premium 650', 156, 2715.0, 35295, 13, 12, '1031 OCT-2026', 245],
    ['NEW:Haywards 2000 650', 120, 1828.48, 18285, 10, 12, '669 Oct-2026', 165],
    ['NEW:Haywards 2000 500 Can', 240, 2770.42, 27704, 10, 24, '679 OCT-26', 125],
    ['NEW:Royal Challenge Lager 650', 36, 1551.43, 4654, 3, 12, '535 AUG-2026', 140],
    ['NEW:Royal Challenge Lager 500 Can', 48, 2327.17, 4654, 2, 24, '529 AUG-2026', 105],
    ['NEW:Royal Challenge Strong 650', 24, 1773.07, 3546, 2, 12, '523 AUG-2023', 160],
    ['NEW:Royal Challenge Strong 500 Can', 48, 2770.42, 5541, 2, 24, '641 OCT-2026', 125],
    ['Budweiser Premium 500', 48, 4432.69, 8865, 2, 24, '1112 OCT-2026', 200],
  ]},
];

initSqlJs().then((SQL) => {
  fs.copyFileSync(DBP, BAK);
  console.log('backup:', BAK);

  const db = new SQL.Database(fs.readFileSync(DBP));
  const q = (s, p) => { const st = db.prepare(s); st.bind(p || []); const out = []; while (st.step()) out.push(st.getAsObject()); st.free(); return out; };
  const one = (s, p) => q(s, p)[0];
  const run = (s, p) => { const st = db.prepare(s); st.run(p || []); st.free(); };

  db.exec('BEGIN');
  try {
    // Reference beer row for excise_class/origin/pack metadata on new SKUs.
    const ref = one("SELECT * FROM inventory_items WHERE id=255");
    console.log('ref beer (Budweiser Magnum 650): class=' + ref.excise_class + ' origin=' + ref.origin + ' unit=' + ref.unit);

    const supId = {};
    for (const name of ['Anmol Spirits', 'Kapil Alcotech LLP']) {
      const ex = one('SELECT id FROM suppliers WHERE LOWER(name)=LOWER(?)', [name]);
      if (ex) { supId[name] = ex.id; console.log('supplier exists:', name, ex.id); }
      else {
        run('INSERT INTO suppliers (name, created_at) VALUES (?, ?)', [name, MOV_TS]);
        supId[name] = one('SELECT MAX(id) id FROM suppliers').id;
        console.log('supplier created:', name, supId[name]);
      }
    }

    // Resolve/create inventory items.
    const itemId = {};
    const newItems = [];
    for (const iv of INVOICES) for (const L of iv.lines) {
      const key = L[0];
      const name = key.startsWith('NEW:') ? key.slice(4) : key;
      const ex = one('SELECT id, mrp FROM inventory_items WHERE LOWER(name)=LOWER(?)', [name]);
      if (ex) { itemId[name] = ex.id; }
      else {
        const sizeMl = name.match(/(\d{3,4})\s*(?:ml)?\s*(?:Can)?$/i);
        const size = sizeMl ? parseInt(sizeMl[1], 10) : null;
        run(`INSERT INTO inventory_items (name, category, current_stock, store_stock, counter_stock, unit, min_stock_level,
              cost_per_unit, is_liquor, bottle_size_ml, excise_class, origin, case_size, mrp, purchase_unit,
              consumption_unit, conversion_qty, is_parent_brand, created_at, updated_at)
             VALUES (?, 'Beer', 0, 0, 0, ?, 0, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
          [name, ref.unit || 'bottles', L[2] / L[5], size, ref.excise_class, ref.origin, ref.case_size, L[7],
           ref.purchase_unit, ref.consumption_unit, ref.conversion_qty, MOV_TS, MOV_TS]);
        itemId[name] = one('SELECT MAX(id) id FROM inventory_items').id;
        newItems.push(name + ' (id ' + itemId[name] + ')');
      }
    }
    console.log('new SKUs:', newItems.join('; ') || 'none');

    // Purchases + items + movements + stock.
    for (const iv of INVOICES) {
      const subtotal = iv.lines.reduce((s, L) => s + L[3], 0);
      run(`INSERT INTO purchases (supplier_id, invoice_number, tp_number, tp_date, invoice_date, received_date,
            subtotal, tax_amount, total_amount, status, notes, vehicle_no, discount_amount,
            created_at, created_by, excise_exempt, paid_amount)
           VALUES (?,?,?,?,?,?,?,0,?,'confirmed',?,?,?,?,?,0,0)`,
        [supId[iv.supplier], iv.inv, iv.tp, RECV, RECV, RECV, subtotal, subtotal - iv.disc,
         iv.note, iv.vehicle, iv.disc, MOV_TS, OWNER]);
      const pid = one('SELECT MAX(id) id FROM purchases').id;
      console.log(`purchase ${pid}: inv ${iv.inv} TP ${iv.tp} ${iv.supplier} subtotal ${subtotal} disc ${iv.disc}`);

      for (const L of iv.lines) {
        const name = L[0].startsWith('NEW:') ? L[0].slice(4) : L[0];
        const iid = itemId[name];
        const rateBtl = Math.round((L[2] / L[5]) * 100) / 100;
        run(`INSERT INTO purchase_items (purchase_id, inventory_item_id, item_name, quantity, unit, rate,
              tax_percent, total_amount, tp_no, qty_cases, case_size, batch_no, mrp, ordered_qty)
             VALUES (?,?,?,?,?,?,0,?,?,?,?,?,?,?)`,
          [pid, iid, name, L[1], 'bottles', rateBtl, L[3], iv.tp, L[4], L[5], L[6], L[7], L[1]]);
        const piid = one('SELECT MAX(id) id FROM purchase_items').id;

        run(`INSERT INTO stock_movements (inventory_item_id, movement_type, quantity, reference_type, reference_id,
              purchase_item_id, reason, notes, created_at, created_by, tp_number, tp_date)
             VALUES (?, 'in', ?, 'purchase', ?, ?, 'purchase', 'Godown TP seed (invoice ' + ? + ')', ?, ?, ?, ?)`,
          [iid, L[1], pid, piid, iv.inv, MOV_TS, OWNER, iv.tp, RECV]);

        run(`UPDATE inventory_items SET store_stock = ROUND(store_stock + ?, 3),
              current_stock = ROUND(store_stock + counter_stock, 3), updated_at = ? WHERE id = ?`, [L[1], MOV_TS, iid]);
      }
    }

    // Backfill MRPs where empty + cost rates; log to mrp_history.
    for (const iv of INVOICES) for (const L of iv.lines) {
      const name = L[0].startsWith('NEW:') ? L[0].slice(4) : L[0];
      const iid = itemId[name];
      run('UPDATE inventory_items SET cost_per_unit = ? WHERE id = ?', [Math.round((L[2] / L[5]) * 100) / 100, iid]);
      const row = one('SELECT mrp FROM inventory_items WHERE id=?', [iid]);
      if ((row.mrp === null || row.mrp === 0) && L[7]) {
        run('UPDATE inventory_items SET mrp = ? WHERE id = ?', [L[7], iid]);
        run(`INSERT INTO mrp_history (inventory_item_id, mrp, recorded_at, source) VALUES (?,?,?,'godown-import')`, [iid, L[7], RECV]);
      }
    }

    // Flag the needs_verification line (RC Strong 650, batch 523 AUG-2023).
    const rc = itemId['Royal Challenge Strong 650'];
    run(`UPDATE purchase_items SET batch_no = batch_no || ' [VERIFY: reads 2023, probably 2026]' WHERE inventory_item_id=? AND batch_no LIKE '523%'`, [rc]);

    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    console.log('FAILED, rolled back:', e.message);
    db.close(); process.exit(1);
  }

  console.log('\n=== VERIFY ===');
  console.log('purchases:', JSON.stringify(q(`SELECT p.id, p.invoice_number, p.tp_number, s.name, p.status, ROUND(p.subtotal) sub, ROUND(p.total_amount) tot, ROUND(p.discount_amount) disc FROM purchases p JOIN suppliers s ON s.id=p.supplier_id`).map(r => Object.values(r))));
  console.log('movements in:', JSON.stringify(one(`SELECT COUNT(*) c, SUM(quantity) btl FROM stock_movements WHERE movement_type='in'`)));
  console.log('stock total:', JSON.stringify(one(`SELECT ROUND(SUM(store_stock),1) store, ROUND(SUM(counter_stock),1) counter, ROUND(SUM(current_stock),1) cur FROM inventory_items WHERE is_liquor=1`)));
  console.log('stocked items:', JSON.stringify(q(`SELECT name, store_stock FROM inventory_items WHERE store_stock<>0 ORDER BY name`).map(r => r.name + '=' + r.store_stock)));

  fs.writeFileSync(DBP, Buffer.from(db.export()));
  db.close();
  console.log('\nwritten back:', DBP, fs.statSync(DBP).size, 'bytes');
});
