// Renders a real-data Category-wise Details A4 doc through the actual
// genericDoc pipeline so the letterhead/table style can be eyeballed in a
// browser. Writes public/_report-preview.html (served by vite dev).
const path = require('path');
const fs = require('fs');
const initSqlJs = require('sql.js');
const { getBizMeta, buildGenericDocHtml } = require('../services/docs/genericDoc.js');

const DB_PATH = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db');

function inr(v) {
  return '₹' + Number(v).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

async function main() {
  const SQL = await initSqlJs();
  const buf = fs.readFileSync(DB_PATH);
  const db = new SQL.Database(buf);
  const biz = getBizMeta(db);

  // Today's item-level sales grouped by menu category, mirroring the
  // Details export shape (name+size, qty pieces, unit rate, amount).
  const stmt = db.prepare(`
    SELECT COALESCE(mi.category, 'Other') as cat,
           bi.item_name_snapshot || CASE WHEN bi.peg_size_ml IS NOT NULL AND bi.peg_size_ml > 0
                THEN ' ' || bi.peg_size_ml || 'ml' ELSE '' END as nm,
           SUM(bi.quantity) as qty,
           MAX(bi.unit_price) as rate,
           SUM(bi.quantity * bi.unit_price) as amount
    FROM bill_items bi
    JOIN bills b ON b.id = bi.bill_id
    LEFT JOIN menu_items mi ON mi.id = bi.menu_item_id
    WHERE date(b.billed_at) = date('now') AND COALESCE(b.is_voided, 0) = 0
    GROUP BY cat, nm
    ORDER BY cat, nm
  `);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();

  // Fallback: if no sales today, take the most recent bill date that has any.
  let usedDate = new Date().toISOString().slice(0, 10);
  if (!rows.length) {
    const q = db.exec("SELECT bill_date FROM bills WHERE COALESCE(is_voided,0)=0 GROUP BY bill_date ORDER BY bill_date DESC LIMIT 1");
    if (q.length && q[0].values.length) {
      usedDate = q[0].values[0][0];
      const s2 = db.prepare(`
        SELECT COALESCE(mi.category, 'Other') as cat,
               bi.item_name_snapshot || CASE WHEN bi.peg_size_ml IS NOT NULL AND bi.peg_size_ml > 0
                    THEN ' ' || bi.peg_size_ml || 'ml' ELSE '' END as nm,
               SUM(bi.quantity) as qty,
               MAX(bi.unit_price) as rate,
               SUM(bi.quantity * bi.unit_price) as amount
        FROM bill_items bi
        JOIN bills b ON b.id = bi.bill_id
        LEFT JOIN menu_items mi ON mi.id = bi.menu_item_id
        WHERE date(b.billed_at) = ? AND COALESCE(b.is_voided, 0) = 0
        GROUP BY cat, nm
        ORDER BY cat, nm
      `);
      s2.bind([usedDate]);
      while (s2.step()) rows.push(s2.getAsObject());
      s2.free();
    }
  }

  const byCat = new Map();
  for (const r of rows) {
    if (!byCat.has(r.cat)) byCat.set(r.cat, []);
    byCat.get(r.cat).push(r);
  }

  const tables = [];
  let grandQty = 0, grandAmt = 0;
  for (const [cat, items] of byCat) {
    let cq = 0, ca = 0;
    for (const it of items) { cq += it.qty; ca += it.amount; }
    grandQty += cq; grandAmt += ca;
    tables.push({
      head: [
        { label: cat },
        { label: 'Qty', right: true },
        { label: 'Rate', right: true },
        { label: 'Amount', right: true },
      ],
      rows: items.map((it) => [it.nm, String(it.qty), inr(it.rate), inr(it.amount)]),
      foot: [[`${cat} — Subtotal`, String(cq), '', inr(ca)]],
    });
  }
  if (tables.length) {
    tables[tables.length - 1].foot.push(['Grand Total', String(grandQty), '', inr(grandAmt)]);
  }

  const doc = {
    title: 'Category-wise Sales — Details',
    subtitle: 'Item-level sales grouped by menu category',
    meta: [
      ['From', usedDate.split('-').reverse().join('-')],
      ['To', usedDate.split('-').reverse().join('-')],
      ['Mode', 'Details'],
    ],
    landscape: false,
    tables,
  };

  const html = buildGenericDocHtml(biz, doc);
  const out = path.join(__dirname, '..', 'public', '_report-preview.html');
  fs.writeFileSync(out, html, 'utf8');
  console.log('written:', out, '| date:', usedDate, '| rows:', rows.length, '| tables:', tables.length);
  db.close();
}

main().catch((e) => { console.error(e); process.exit(1); });


