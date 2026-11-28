const initSqlJs = require('sql.js');
const fs = require('fs');
const p = process.env.APPDATA + '\\samindra\\clients\\hotel-deepali\\samindra.db';
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(p));
  const q = (s, b) => { const st = db.prepare(s); st.bind(b||[]); const o=[]; while(st.step()) o.push(st.getAsObject()); st.free(); return o; };
  console.log('peg items w/o inventory link:', q(`SELECT COUNT(*) n FROM menu_items mi WHERE mi.peg_size_ml IS NOT NULL AND mi.is_available=1 AND mi.inventory_item_id IS NULL`)[0].n);
  console.log('peg > btl or peg w/o btl (available):', q(`SELECT COUNT(*) n FROM menu_items mi LEFT JOIN inventory_items ii ON ii.id=mi.inventory_item_id WHERE mi.peg_size_ml IS NOT NULL AND mi.is_available=1 AND (ii.bottle_size_ml IS NULL OR mi.peg_size_ml > ii.bottle_size_ml)`)[0].n);
  console.log('\nsold peg rows lacking bottle link (2d):');
  for (const r of q(`SELECT oi.item_name, mi.peg_size_ml, ii.bottle_size_ml, SUM(oi.quantity) q
    FROM order_items oi JOIN orders o ON oi.order_id=o.id
    LEFT JOIN bills b ON b.order_id=o.id AND COALESCE(b.is_voided,0)=0
    JOIN menu_items mi ON mi.id=oi.menu_item_id
    LEFT JOIN inventory_items ii ON ii.id=mi.inventory_item_id
    WHERE o.status='paid' AND date(COALESCE(b.paid_at,b.billed_at,o.updated_at))>=date('now','localtime','-1 day')
    AND mi.peg_size_ml IS NOT NULL AND ii.bottle_size_ml IS NULL
    GROUP BY oi.item_name LIMIT 10`))
    console.log(`  ${r.item_name} peg=${r.peg_size_ml} qty=${r.q}`);
  const sum = q(`SELECT SUM(oi.quantity) qty, SUM(oi.quantity*oi.unit_price) rev, COUNT(DISTINCT o.id) orders
    FROM order_items oi JOIN orders o ON oi.order_id=o.id
    LEFT JOIN bills b ON b.order_id=o.id AND COALESCE(b.is_voided,0)=0
    WHERE o.status='paid' AND date(COALESCE(b.paid_at,b.billed_at,o.updated_at)) BETWEEN date('now','localtime','-1 day') AND date('now','localtime')`);
  console.log('\n2-day totals:', JSON.stringify(sum[0]));
  const cats = q(`SELECT COALESCE(c.name,'Uncategorised') cat, SUM(oi.quantity) qty, SUM(oi.quantity*oi.unit_price) rev
    FROM order_items oi JOIN orders o ON oi.order_id=o.id
    LEFT JOIN bills b ON b.order_id=o.id AND COALESCE(b.is_voided,0)=0
    LEFT JOIN menu_items mi ON oi.menu_item_id=mi.id
    LEFT JOIN categories c ON mi.category_id=c.id
    WHERE o.status='paid' AND date(COALESCE(b.paid_at,b.billed_at,o.updated_at)) BETWEEN date('now','localtime','-1 day') AND date('now','localtime')
    GROUP BY c.id ORDER BY rev DESC`);
  let t=0; for (const r of cats){ t+=r.rev; console.log(`  ${r.cat}: qty ${r.qty}  ₹${r.rev.toFixed(0)}`); }
  console.log('  TOTAL ₹' + t.toFixed(0));
  db.close();
});
