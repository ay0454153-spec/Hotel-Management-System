// Seed demo PAID bills across all sellable categories on the hotel-deepali
// client DB — runs the REAL BillingTransactionService (order -> order_items ->
// bill -> bill_items -> stock consumption -> payment) so everything stays
// consistent (numbering, tax, stock movements, payments ledger).
//
// USAGE: electron MUST be closed (app holds the db in memory and would
// clobber this write on saveDb). Then:  node scripts\_seed_demo_bills.js
//
// Spread: ~2/3 of the total on YESTERDAY (12:00-23:50), ~1/3 on TODAY
// (00:10 - now). All bills fully paid (cash / upi / card mix), orders 'paid',
// tables released. Timestamps backdated on orders/order_v2_status/bills/
// payments/stock_movements.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const { BillingTransactionService } = require('../services/commercial/BillingTransactionService');

const DBP = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const BAK = DBP + `.pre-demobills-${stamp}.bak`;

const TARGET_YDAY = 42000;   // grand_total target, yesterday
const TARGET_TODAY = 34000;  // grand_total target, today
const OWNER_ID = 1;          // Tushar Bhosale (owner)

// ------- helpers -------
const pad = (n) => String(n).padStart(2, '0');
const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const ri = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

initSqlJs().then((SQL) => {
  fs.copyFileSync(DBP, BAK);
  console.log('backup:', BAK);
  const db = new SQL.Database(fs.readFileSync(DBP));
  const q = (s, b) => {
    const st = db.prepare(s); st.bind(b || []);
    const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o;
  };
  const tx = new BillingTransactionService(db);

  console.log('tax settings:', JSON.stringify(q("SELECT key, value FROM settings WHERE key IN ('food_gst_percent','liquor_gst_percent')")));
  console.log('tax_profiles:', q('SELECT COUNT(*) n FROM tax_profiles')[0]?.n ?? 'n/a');

  const tables = q("SELECT id FROM tables WHERE COALESCE(ledger,0)=0 AND COALESCE(status,'available')!='inactive'").map(r => r.id);
  console.log('sellable tables:', tables.length);

  // ---- item pools per category id (Deepali) ----
  const items = (catId) => q(`SELECT mi.id, mi.name, mi.price, mi.inventory_item_id, mi.peg_size_ml, ii.bottle_size_ml
    FROM menu_items mi LEFT JOIN inventory_items ii ON ii.id = mi.inventory_item_id
    WHERE mi.category_id = ? AND mi.is_available = 1 AND mi.price > 0`, [catId]);

  const CATS = { imfl: 38, mml: 39, food: 43, wine: 40, ferm: 41, cold: 28, mild: 42, cig: 33, snack: 31 };
  const P = {};
  for (const [k, id] of Object.entries(CATS)) P[k] = items(id);
  for (const [k, v] of Object.entries(P)) console.log(`pool ${k}: ${v.length}`);
  const pegs = [...P.imfl, ...P.mml].filter(i => i.peg_size_ml && i.peg_size_ml <= 90);
  const sealed = [...P.imfl, ...P.mml, ...P.wine].filter(i => !i.peg_size_ml || i.peg_size_ml >= 180);
  const beers = [...P.ferm, ...P.mild];
  const sides = [...P.cold, ...P.cig, ...P.snack];
  console.log(`pegs ${pegs.length} | sealed ${sealed.length} | beers ${beers.length} | sides ${sides.length} | food ${P.food.length}`);

  const line = (it, qty) => ({
    menu_item_id: it.id, name: it.name, quantity: qty, unit_price: it.price,
    inventory_item_id: it.inventory_item_id, peg_size_ml: it.peg_size_ml, bottle_size_ml: it.bottle_size_ml,
  });

  const buildLines = () => {
    const t = Math.random();
    const L = [];
    const add = (pool, n, qmin, qmax) => { for (let i = 0; i < n; i++) { const it = pick(pool); if (!L.some(l => l.menu_item_id === it.id)) L.push(line(it, ri(qmin, qmax))); } };
    if (t < 0.45) {            // peg-heavy bar bill
      add(pegs.length ? pegs : sealed, ri(2, 4), 1, 4);
      if (Math.random() < 0.35) add(sides, 1, 1, 2);
    } else if (t < 0.62) {     // sealed bottle(s)
      add(sealed, ri(1, 2), 1, 2);
      if (Math.random() < 0.5) add(beers, ri(1, 3), 1, 2);
      if (Math.random() < 0.3) add(sides, 1, 1, 2);
    } else if (t < 0.74) {     // beer round
      add(beers, ri(2, 4), 1, 4);
      if (Math.random() < 0.4) add(sides, 1, 1, 2);
    } else {                   // food bill
      add(P.food, ri(2, 4), 1, 2);
      add(P.cold.length ? P.cold : sides, ri(1, 2), 1, 2);
    }
    return L;
  };

  const payMethod = () => { const r = Math.random(); return r < 0.72 ? 'cash' : r < 0.93 ? 'upi' : 'card'; };

  // ---- time slots ----
  const yday = new Date(); yday.setDate(yday.getDate() - 1);
  const mkTimes = (base, n, hMin, hMax) => {
    const out = [];
    for (let i = 0; i < n; i++) {
      const d = new Date(base);
      d.setHours(ri(hMin, hMax), ri(0, 59), ri(0, 59), 0);
      out.push(d);
    }
    return out.sort((a, b) => a - b);
  };
  const now = new Date();
  const timesToday = mkTimes(now, 60, 0, now.getHours() > 0 ? now.getHours() - 1 : 0)
    .map(d => { if (d > now) d.setMinutes(Math.max(0, now.getMinutes() - ri(3, 15))); return d; })
    .sort((a, b) => a - b);
  const timesYday = mkTimes(yday, 60, 12, 23);

  const runDay = (label, times, target) => {
    let total = 0, n = 0;
    while (total < target && n < times.length) {
      const lines = buildLines();
      if (!lines.length) continue;
      const tableId = pick(tables);
      const maxMov = q('SELECT COALESCE(MAX(id),0) m FROM stock_movements')[0].m;
      let bill;
      try {
        bill = tx.generateBill({
          orderId: null, tableId, userId: OWNER_ID,
          items: lines, totals: {},
          paymentMethod: payMethod(), createdBy: OWNER_ID,
        });
      } catch (e) { console.log(`  gen fail (${e.message}) — skipped`); continue; }
      const pay = tx.completePayment({ billId: bill.billId, paymentMethod: 'cash' });
      const when = fmt(times[n]); n++;
      // backdate everything this bill touched
      db.run('UPDATE orders SET created_at=?, updated_at=? WHERE id=?', [when, when, bill.orderId]);
      try { db.run('UPDATE order_v2_status SET updated_at=? WHERE order_id=?', [when, bill.orderId]); } catch (_) {}
      db.run('UPDATE bills SET billed_at=?, paid_at=? WHERE id=?', [when, when, bill.billId]);
      db.run('UPDATE payments SET created_at=?, completed_at=? WHERE bill_id=?', [when, when, bill.billId]);
      db.run('UPDATE stock_movements SET created_at=? WHERE id>?', [when, maxMov]);
      const g = q('SELECT grand_total FROM bills WHERE id=?', [bill.billId])[0].grand_total;
      total += Number(g);
      console.log(`  ${label} ${bill.billNumber}  T${tableId}  ₹${g}  (${lines.length} lines)  cum ₹${total.toFixed(0)}`);
    }
    return { n, total };
  };

  console.log('\n--- YESTERDAY ---');
  const y = runDay('Y', timesYday, TARGET_YDAY);
  console.log('\n--- TODAY ---');
  const t = runDay('T', timesToday, TARGET_TODAY);

  fs.writeFileSync(DBP, Buffer.from(db.export()));

  // ---- verify: same query the Category-wise Sales report runs ----
  const rep = q(`SELECT COALESCE(c.name,'Uncategorised') cat, SUM(oi.quantity*oi.unit_price) rev, SUM(oi.quantity) qty
    FROM order_items oi JOIN orders o ON oi.order_id=o.id
    LEFT JOIN bills b ON b.order_id=o.id AND COALESCE(b.is_voided,0)=0
    LEFT JOIN menu_items mi ON oi.menu_item_id=mi.id
    LEFT JOIN categories c ON mi.category_id=c.id
    WHERE o.status='paid' AND date(COALESCE(b.paid_at,b.billed_at,o.updated_at)) BETWEEN date('now','localtime','-1 day') AND date('now','localtime')
    GROUP BY c.id ORDER BY rev DESC`);
  console.log('\n=== REPORT PREVIEW (yday+today) ===');
  let g = 0;
  for (const r of rep) { g += r.rev; console.log(`  ${r.cat}: qty ${r.qty}  ₹${r.rev.toFixed(0)}`); }
  console.log(`  TOTAL ₹${g.toFixed(0)}  | bills created: ${y.n + t.n} (y ${y.n}/₹${y.total.toFixed(0)}, t ${t.n}/₹${t.total.toFixed(0)})`);
  db.close();
});
