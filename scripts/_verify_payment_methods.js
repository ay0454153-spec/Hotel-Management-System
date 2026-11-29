// Replicates the new reports:paymentMethods logic on the live DB (read-only).
const fs = require('fs');
const initSqlJs = require('sql.js');
(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(process.env.APPDATA + '\\samindra\\clients\\hotel-deepali\\samindra.db'));
  const q = (sql, p = []) => { const st = db.prepare(sql); st.bind(p); const r = []; while (st.step()) r.push(st.getAsObject()); st.free(); return r; };
  const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

  for (const [start, end] of [['2026-11-29', '2026-11-29'], ['2026-10-30', '2026-11-29']]) {
    const legs = q(`SELECT p.bill_id, p.method, p.amount, p.status, b.grand_total
      FROM payments p JOIN bills b ON b.id = p.bill_id
      WHERE date(COALESCE(p.completed_at, p.created_at)) BETWEEN date(?) AND date(?)
        AND COALESCE(b.is_voided,0)=0`, [start, end]);
    const billPaid = new Map();
    for (const r of q(`SELECT bill_id,
        SUM(CASE WHEN status='completed' THEN amount WHEN status='refunded' THEN -amount ELSE 0 END) AS paid,
        SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) AS legs
      FROM payments GROUP BY bill_id`)) billPaid.set(r.bill_id, r);
    const khata = q(`SELECT b.id, b.grand_total,
        COALESCE((SELECT SUM(CASE WHEN p.status='completed' THEN p.amount WHEN p.status='refunded' THEN -p.amount ELSE 0 END)
                  FROM payments p WHERE p.bill_id=b.id),0) AS collected
      FROM bills b WHERE b.payment_method='khata' AND COALESCE(b.is_voided,0)=0
        AND date(b.paid_at) BETWEEN date(?) AND date(?)`, [start, end]);
    const legacy = q(`SELECT b.id, b.payment_method, b.grand_total FROM bills b
      WHERE date(b.paid_at) BETWEEN date(?) AND date(?) AND COALESCE(b.is_voided,0)=0
        AND COALESCE(b.payment_method,'cash') <> 'khata'
        AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.bill_id=b.id AND p.status='completed')`, [start, end]);

    const rows = new Map();
    const row = (m) => { if (!rows.has(m)) rows.set(m, { payment_method: m, _bills: new Set(), _part: new Set(), total: 0, part_total: 0 }); return rows.get(m); };
    ['cash', 'upi', 'card', 'khata'].forEach(row);
    const gtOf = new Map();
    const signed = (l) => (l.status === 'completed' ? 1 : -1) * (Number(l.amount) || 0);
    for (const l of legs) {
      gtOf.set(l.bill_id, Number(l.grand_total) || 0);
      if (l.status !== 'completed' && l.status !== 'refunded') continue;
      const r = row(l.method || 'cash'); r.total += signed(l);
      if (l.status === 'completed') r._bills.add(l.bill_id);
    }
    for (const l of legs) {
      if (l.status !== 'completed' && l.status !== 'refunded') continue;
      const info = billPaid.get(l.bill_id) || { paid: 0, legs: 0 };
      const gt = gtOf.get(l.bill_id) || 0;
      if (info.legs > 1 || Number(info.paid) < gt - 0.005) {
        const r = row(l.method || 'cash'); r._part.add(l.bill_id); r.part_total += signed(l);
      }
    }
    for (const b of legacy) { const r = row(b.payment_method || 'cash'); r.total += Number(b.grand_total) || 0; r._bills.add(b.id); }
    for (const k of khata) {
      const r = row('khata');
      const out = Math.max(0, (Number(k.grand_total) || 0) - (Number(k.collected) || 0));
      r.total += out; r._bills.add(k.id);
      if (k.collected > 0.005 && out > 0.005) { r._part.add(k.id); r.part_total += out; }
    }
    const ORDER = { cash: 0, upi: 1, card: 2, khata: 3, room: 4 };
    const out = [...rows.values()].map(r => ({ m: r.payment_method, bills: r._bills.size, total: round2(r.total), part: r._part.size, part_total: round2(r.part_total) }))
      .sort((a, b) => (ORDER[a.m] ?? 9) - (ORDER[b.m] ?? 9) || b.total - a.total);
    console.log(`\n=== ${start}..${end} ===`);
    out.forEach(r => console.log(`  ${r.m.padEnd(6)} bills=${r.bills} total=${r.total} part=${r.part} (₹${r.part_total})`));
    console.log(`  legacy_fallback_bills=${legacy.length} khata_bills=${khata.length}`);

    // Cross-check: total billed (non-voided, paid_at in range) vs old query
    const old = q(`SELECT payment_method, COUNT(*) c, SUM(grand_total) t FROM bills
      WHERE date(paid_at) BETWEEN date(?) AND date(?) AND COALESCE(is_voided,0)=0 GROUP BY payment_method`, [start, end]);
    console.log('  OLD query:', JSON.stringify(old));
  }
})().catch(e => { console.error(e); process.exit(1) });
