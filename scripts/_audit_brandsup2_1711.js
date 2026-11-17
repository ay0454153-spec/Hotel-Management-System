// READ-ONLY audit part 2 — clean JSON output (console.table mangles in pwsh)
const initSqlJs = require('sql.js')
const fs = require('fs')
const path = require('path')
const os = require('os')

const dbPath = path.join(os.tmpdir(), '_audit_sarovar_1711.db')
initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) }).then(SQL => {
  const db = new SQL.Database(fs.readFileSync(dbPath))
  const all = (q, ...a) => {
    const s = db.prepare(q); s.bind(a)
    const r = []; while (s.step()) r.push(s.getAsObject()); s.free(); return r
  }
  const out = {}

  out.exact_report_query_nov = all(`SELECT COUNT(*) n FROM (
    SELECT mi.id FROM order_items oi
    JOIN orders o ON oi.order_id=o.id
    JOIN menu_items mi ON oi.menu_item_id=mi.id
    JOIN inventory_items ii ON mi.inventory_item_id=ii.id
    WHERE o.status='paid' AND date(o.updated_at) BETWEEN '2026-11-01' AND '2026-11-17'
      AND ii.is_liquor=1 AND COALESCE(o.ledger,0)=0 GROUP BY mi.id)`)

  out.bill_items_liquor_nov = all(`SELECT COUNT(*) lines, SUM(bi.quantity) units,
    SUM(bi.line_total) revenue, COUNT(DISTINCT b.id) bills
    FROM bill_items bi
    JOIN bills b ON bi.bill_id=b.id AND COALESCE(b.is_voided,0)=0
    LEFT JOIN inventory_items ii ON ii.id=bi.inventory_item_id
    WHERE date(b.paid_at) BETWEEN '2026-11-01' AND '2026-11-17'
      AND COALESCE(ii.is_liquor,0)=1`)

  out.orders_alltime = all(`SELECT status, COUNT(*) n FROM orders GROUP BY status`)
  out.paid_orders_by_month = all(`SELECT substr(date(updated_at),1,7) m, COUNT(*) n
    FROM orders WHERE status='paid' GROUP BY 1`)
  out.bills_by_month = all(`SELECT substr(date(paid_at),1,7) m, COUNT(*) n, SUM(grand_total) rev
    FROM bills WHERE COALESCE(is_voided,0)=0 AND paid_at IS NOT NULL GROUP BY 1`)
  out.liquor_bill_items_alltime = all(`SELECT COUNT(*) n FROM bill_items bi
    JOIN bills b ON bi.bill_id=b.id
    LEFT JOIN inventory_items ii ON ii.id=bi.inventory_item_id
    WHERE COALESCE(b.is_voided,0)=0 AND COALESCE(ii.is_liquor,0)=1`)
  out.bill_items_no_iid = all(`SELECT COUNT(*) n, COUNT(DISTINCT bi.item_name_snapshot) names
    FROM bill_items bi JOIN bills b ON bi.bill_id=b.id
    WHERE COALESCE(b.is_voided,0)=0 AND bi.inventory_item_id IS NULL
      AND date(b.paid_at) BETWEEN '2026-11-01' AND '2026-11-17'`)

  out.supplier_stats = all(`SELECT s.id, s.name, COUNT(p.id) bills,
    COALESCE(SUM(p.total_amount),0) total, MIN(p.invoice_date) first_bill, MAX(p.invoice_date) last_bill
    FROM suppliers s LEFT JOIN purchases p ON p.supplier_id=s.id
    GROUP BY s.id ORDER BY s.id`)

  out.brands_pinned = all(`SELECT s.id, s.name, COUNT(i.id) pinned
    FROM suppliers s LEFT JOIN inventory_items i
      ON i.preferred_supplier_id=s.id AND COALESCE(i.is_liquor,0)=1
    GROUP BY s.id ORDER BY s.id`)

  out.anmol_kapil_rows = all(`SELECT * FROM suppliers WHERE name LIKE '%Anmol%' OR name LIKE '%Alcotech%'`)

  // are these two vendors referenced anywhere at all?
  out.anmol_kapil_references = {
    purchases: all(`SELECT COUNT(*) n FROM purchases WHERE supplier_id IN (SELECT id FROM suppliers WHERE name LIKE '%Anmol%' OR name LIKE '%Alcotech%')`),
    inventory_pins: all(`SELECT COUNT(*) n FROM inventory_items WHERE preferred_supplier_id IN (SELECT id FROM suppliers WHERE name LIKE '%Anmol%' OR name LIKE '%Alcotech%')`),
    dues: all(`SELECT COUNT(*) n FROM supplier_dues WHERE supplier_id IN (SELECT id FROM suppliers WHERE name LIKE '%Anmol%' OR name LIKE '%Alcotech%')`),
    payments: all(`SELECT COUNT(*) n FROM supplier_payments WHERE supplier_id IN (SELECT id FROM suppliers WHERE name LIKE '%Anmol%' OR name LIKE '%Alcotech%')`),
  }

  console.log(JSON.stringify(out, null, 1))
  db.close()
})
