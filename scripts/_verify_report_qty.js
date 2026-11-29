// Read-only verification of the bottle-equivalent qty change.
// Runs the new reports:topProducts SQL on the live hotel-deepali DB and
// sanity-checks ml_sold / bottle-equivalents vs the register convention.
const fs = require('fs');
const initSqlJs = require('sql.js');
const DST = `${process.env.APPDATA}\\samindra\\clients\\hotel-deepali\\samindra.db`;

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DST));
  const q = (s, p = []) => { const st = db.prepare(s); st.bind(p); const r = []; while (st.step()) r.push(st.getAsObject()); st.free(); return r; };

  // Same date range the user was looking at — last 30 days covers recent sales.
  const start = '2026-10-30', end = '2026-11-29';

  const rows = q(`
    SELECT oi.item_name, mi.price as current_price,
      MIN(COALESCE(c.name,'Uncategorised')) as category,
      SUM(oi.quantity) as qty_sold,
      SUM(oi.quantity * COALESCE(NULLIF(mi.peg_size_ml, 0), ii.bottle_size_ml, 0)) as ml_sold,
      MIN(ii.bottle_size_ml) as bottle_size_ml,
      MIN(mi.peg_size_ml) as peg_size_ml,
      SUM(oi.quantity * oi.unit_price) as revenue
    FROM order_items oi
    JOIN orders o ON oi.order_id=o.id
    LEFT JOIN bills b ON b.order_id = o.id AND COALESCE(b.is_voided,0)=0
    LEFT JOIN menu_items mi ON oi.menu_item_id=mi.id
    LEFT JOIN inventory_items ii ON mi.inventory_item_id=ii.id
    LEFT JOIN categories c ON mi.category_id=c.id
    WHERE o.status='paid' AND date(COALESCE(b.paid_at, b.billed_at, o.updated_at)) BETWEEN date(?) AND date(?)
    GROUP BY oi.item_name
    ORDER BY revenue DESC
    LIMIT 40
  `, [start, end]);

  console.log(`rows=${rows.length} range=${start}..${end}\n`);
  let problems = [];
  let liquor = 0, nonVol = 0;
  const sample = [];
  for (const r of rows) {
    const bs = Number(r.bottle_size_ml) || 0;
    const ml = Number(r.ml_sold) || 0;
    const qty = Number(r.qty_sold) || 0;
    // Expected ml per the formula
    const expMl = qty * (r.peg_size_ml > 0 ? r.peg_size_ml : bs);
    if (Math.abs(ml - expMl) > 0.01) problems.push(`ml_sold mismatch: ${r.item_name} ml=${ml} exp=${expMl}`);
    const btlEq = bs > 0 && ml > 0 ? ml / bs : 0;
    if (bs > 0) liquor++; else nonVol++;
    if (btlEq > 0 && Math.abs(btlEq - qty) > 0.001) {
      sample.push({ name: r.item_name, cat: r.category, qty, peg: r.peg_size_ml, btl: bs, ml, btlEq: +btlEq.toFixed(3) });
    } else if (liquor + nonVol <= 12) {
      sample.push({ name: r.item_name, cat: r.category, qty, peg: r.peg_size_ml, btl: bs, ml, btlEq: +btlEq.toFixed(3) });
    }
  }
  console.log('--- sample rows (qty vs bottle-equivalent) ---');
  for (const s of sample.slice(0, 25)) console.log(JSON.stringify(s));
  console.log(`\nliquor-linked rows=${liquor} no-bottle rows=${nonVol}`);

  // Cross-check vs register convention: register counts poured ml via
  // stock_movements sales (pegged menu items drain the linked SKU). Sum
  // movement 'sale' ml-equivalent for pegged items in the window and compare
  // with order-line ml_sold per inventory item.
  const movs = q(`
    SELECT m.inventory_item_id, SUM(ABS(m.quantity)) as mov_qty
    FROM stock_movements m
    WHERE m.reason='sale' AND date(m.created_at) BETWEEN date(?) AND date(?)
    GROUP BY m.inventory_item_id
  `, [start, end]);
  const movMap = new Map(movs.map(m => [m.inventory_item_id, m.mov_qty]));
  const perItem = q(`
    SELECT mi.inventory_item_id,
      SUM(oi.quantity * COALESCE(NULLIF(mi.peg_size_ml,0), ii.bottle_size_ml, 0)) as ml_sold,
      MIN(ii.bottle_size_ml) as bs
    FROM order_items oi
    JOIN orders o ON oi.order_id=o.id
    LEFT JOIN bills b ON b.order_id = o.id AND COALESCE(b.is_voided,0)=0
    JOIN menu_items mi ON oi.menu_item_id=mi.id
    JOIN inventory_items ii ON mi.inventory_item_id=ii.id
    WHERE o.status='paid' AND date(COALESCE(b.paid_at, b.billed_at, o.updated_at)) BETWEEN date(?) AND date(?)
      AND ii.bottle_size_ml > 0
    GROUP BY mi.inventory_item_id
  `, [start, end]);
  console.log('\n--- register cross-check: order-line ml → bottle-eq vs stock_movements ---');
  let checked = 0, drift = 0;
  for (const p of perItem) {
    const bs = p.bs || 0; if (!bs) continue;
    const orderBtl = p.ml_sold / bs;
    const movBtl = movMap.get(p.inventory_item_id);
    if (movBtl == null) continue;
    checked++;
    // movements are in bottle units (sealed) or peg-ml fractions converted —
    // register books ABS(quantity) in bottle equivalents already for pegged
    // pours (pour movements store bottle fractions). Compare directly.
    if (Math.abs(orderBtl - movBtl) > 0.05) {
      drift++;
      if (drift <= 12) console.log(`  drift inv=${p.inventory_item_id} orderBtlEq=${orderBtl.toFixed(3)} movQty=${movBtl}`);
    }
  }
  console.log(`checked=${checked} drifted=${drift}`);

  console.log('\n--- problems ---');
  console.log(problems.length ? problems.join('\n') : 'none');
})().catch(e => { console.error(e); process.exit(1) });
