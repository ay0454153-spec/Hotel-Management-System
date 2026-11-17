// READ-ONLY — status of the 4 foreign-seeded purchases for suppliers 12,13
const initSqlJs = require('sql.js')
const fs = require('fs')
const path = require('path')
const os = require('os')

initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) }).then(SQL => {
  const db = new SQL.Database(fs.readFileSync(path.join(os.tmpdir(), '_audit_sarovar_1711.db')))
  const all = (q) => { const s = db.prepare(q); const r = []; while (s.step()) r.push(s.getAsObject()); s.free(); return r }
  console.log(JSON.stringify({
    purchases_12_13: all(`SELECT id, supplier_id, tp_number, status, total_amount, invoice_date, notes FROM purchases WHERE supplier_id IN (12,13)`),
    purchase_items_rows: all(`SELECT purchase_id, COUNT(*) lines, COUNT(DISTINCT inventory_item_id) items FROM purchase_items WHERE purchase_id IN (SELECT id FROM purchases WHERE supplier_id IN (12,13)) GROUP BY purchase_id`),
    stock_moves_from_them: all(`SELECT reference_id, COUNT(*) n FROM stock_movements WHERE reason='purchase' AND reference_id IN (SELECT id FROM purchases WHERE supplier_id IN (12,13)) GROUP BY reference_id`),
    moves_any_reason: all(`SELECT reason, COUNT(*) n FROM stock_movements WHERE reference_id IN (SELECT id FROM purchases WHERE supplier_id IN (12,13)) GROUP BY reason`),
  }, null, 1))
  db.close()
})
