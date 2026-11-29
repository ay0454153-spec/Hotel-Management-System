// Check today's (2026-11-29) order lines for the brands shown in the screenshot.
const fs = require('fs');
const initSqlJs = require('sql.js');
(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(process.env.APPDATA + '\\samindra\\clients\\hotel-deepali\\samindra.db'));
  const q = (s, p = []) => { const st = db.prepare(s); st.bind(p); const r = []; while (st.step()) r.push(st.getAsObject()); st.free(); return r; };
  const rows = q(`SELECT oi.item_name, SUM(oi.quantity) qty, oi.unit_price, mi.peg_size_ml, ii.bottle_size_ml
    FROM order_items oi JOIN orders o ON oi.order_id=o.id
    LEFT JOIN bills b ON b.order_id=o.id AND COALESCE(b.is_voided,0)=0
    LEFT JOIN menu_items mi ON oi.menu_item_id=mi.id
    LEFT JOIN inventory_items ii ON mi.inventory_item_id=ii.id
    WHERE o.status='paid' AND date(COALESCE(b.paid_at,b.billed_at,o.updated_at))='2026-11-29'
    GROUP BY oi.item_name, oi.unit_price
    ORDER BY oi.item_name`);
  rows.forEach(r => console.log(JSON.stringify(r)));

  // brand-level bottle-equivalent check for the 4 IMFL brands in screenshot
  const brands = {};
  for (const r of rows) {
    const stem = r.item_name.replace(/\s*(pet|can)?\s*\d+\s*ml.*$/i, '').trim();
    const b = brands[stem] = brands[stem] || { ml: 0, bs: 0, lines: [] };
    const bs = Number(r.bottle_size_ml) || 0;
    const per = Number(r.peg_size_ml) > 0 ? r.peg_size_ml : bs;
    b.ml += (r.qty || 0) * per; if (bs) b.bs = bs;
    b.lines.push(r.item_name + ' x' + r.qty + (per ? ` (${r.qty * per}ml)` : ''));
  }
  console.log('--- brand bottle-equiv (display = ml/bottle_size) ---');
  for (const [k, b] of Object.entries(brands)) {
    if (!b.bs) continue;
    const eq = b.ml / b.bs;
    console.log(`${k}: ${b.lines.join(', ')} => ${b.ml}ml / ${b.bs}ml = ${eq.toFixed(2)} btl`);
  }
})().catch(e => { console.error(e); process.exit(1) });
