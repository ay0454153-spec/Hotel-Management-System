const fs = require('fs'), os = require('os'), path = require('path');
(async () => {
  const SQL = await require('sql.js')();
  const db = new SQL.Database(fs.readFileSync(path.join(os.homedir(), 'AppData/Roaming/samindra/clients/sarovar/samindra.db')));
  const all = (q, p = []) => { const st = db.prepare(q); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o; };
  const rows = all(`
    SELECT bi.inventory_item_id, ii.name AS brand_name, ii.bottle_size_ml, ii.unit, ii.is_liquor,
      bi.item_name_snapshot AS item_name, bi.peg_size_ml,
      SUM(bi.quantity) AS qty, SUM(bi.line_total) AS revenue,
      SUM(bi.quantity * COALESCE(bi.peg_size_ml, ii.bottle_size_ml, 0)) AS consumed_ml
    FROM bill_items bi
    JOIN bills b ON bi.bill_id = b.id
    JOIN inventory_items ii ON bi.inventory_item_id = ii.id
    WHERE date(b.paid_at) BETWEEN date('2025-01-01') AND date('2026-12-31')
      AND COALESCE(b.is_voided, 0) = 0
    GROUP BY bi.inventory_item_id, bi.item_name_snapshot
    ORDER BY consumed_ml DESC LIMIT 15`, []);
  console.log(JSON.stringify(rows, null, 1));
  const skus = new Set(rows.map(r => r.inventory_item_id));
  console.log('rows:', rows.length, '| distinct SKUs:', skus.size);
  console.log('total bill_items with SKU link:', JSON.stringify(all(`SELECT COUNT(*) c FROM bill_items WHERE inventory_item_id IS NOT NULL`)));
})();
