// READ-ONLY audit — copies live DB to temp, answers:
//  1) why Brand-wise Sales shows "No liquor sales" for 01–17 Nov 2026
//  2) whether Anmol Spirits / Kapil Alcotec LLP are real vendors here and
//     why they show 0 brands / 0 bills
const initSqlJs = require('sql.js')
const fs = require('fs')
const path = require('path')
const os = require('os')

const SRC = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'sarovar', 'samindra.db')
const TMP = path.join(os.tmpdir(), '_audit_sarovar_1711.db')
fs.copyFileSync(SRC, TMP)

const all = (db, sql, ...args) => {
  const st = db.prepare(sql); st.bind(args)
  const out = []; while (st.step()) out.push(st.getAsObject()); st.free(); return out
}
const one = (db, sql, ...args) => all(db, sql, ...args)[0] || {}

initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) }).then(SQL => {
  const db = new SQL.Database(fs.readFileSync(TMP))
  const P = (t, r) => { console.log(`\n=== ${t} ===`); console.table(r) }

  // ---------- ISSUE 1: brand-wise sales empty ----------
  P('orders paid in Nov 1-17 (by status)', all(db,
    `SELECT status, COUNT(*) n FROM orders
     WHERE date(updated_at) BETWEEN '2026-11-01' AND '2026-11-17' GROUP BY status`))

  P('orders.ledger distinct (paid only, Nov)', all(db,
    `SELECT COALESCE(ledger,0) ledger, COUNT(*) n FROM orders
     WHERE status='paid' AND date(updated_at) BETWEEN '2026-11-01' AND '2026-11-17' GROUP BY 1`))

  P('is_liquor flag distribution (inventory_items)', all(db,
    `SELECT COALESCE(is_liquor,0) is_liquor, COUNT(*) n FROM inventory_items GROUP BY 1`))

  P('menu_items → inventory link coverage', all(db,
    `SELECT CASE WHEN mi.inventory_item_id IS NULL THEN 'no link'
                WHEN ii.id IS NULL THEN 'dangling'
                ELSE 'linked' END link_state,
            COALESCE(ii.is_liquor,0) liq, COUNT(*) n
     FROM menu_items mi LEFT JOIN inventory_items ii ON ii.id = mi.inventory_item_id
     GROUP BY 1, 2 ORDER BY 3 DESC`))

  P('exact report query — same SQL, November', all(db,
    `SELECT COUNT(*) rows_would_return FROM (
       SELECT mi.id
       FROM order_items oi
       JOIN orders o ON oi.order_id = o.id
       JOIN menu_items mi ON oi.menu_item_id = mi.id
       JOIN inventory_items ii ON mi.inventory_item_id = ii.id
       WHERE o.status='paid' AND date(o.updated_at) BETWEEN '2026-11-01' AND '2026-11-17'
         AND ii.is_liquor=1 AND COALESCE(o.ledger,0)=0
       GROUP BY mi.id)`))

  P('same but WITHOUT is_liquor filter — how much is excluded by the flag', one(db,
    `SELECT COUNT(*) rows_in_range FROM (
       SELECT mi.id
       FROM order_items oi
       JOIN orders o ON oi.order_id=o.id
       JOIN menu_items mi ON oi.menu_item_id=mi.id
       LEFT JOIN inventory_items ii ON mi.inventory_item_id=ii.id
       WHERE o.status='paid' AND date(o.updated_at) BETWEEN '2026-11-01' AND '2026-11-17'
       GROUP BY mi.id)`))

  P('paid orders — date sanity (updated_at vs created_at spread)', all(db,
    `SELECT MIN(date(updated_at)) first_upd, MAX(date(updated_at)) last_upd, COUNT(*) n
     FROM orders WHERE status='paid'`))

  P('bills paid in Nov (parallel path — do sales exist at all?)', one(db,
    `SELECT COUNT(*) bills, COALESCE(SUM(grand_total),0) revenue
     FROM bills WHERE COALESCE(is_voided,0)=0
       AND date(paid_at) BETWEEN '2026-11-01' AND '2026-11-17'`))

  P('bill_items liquor lines in Nov — the path the report IGNORES', all(db,
    `SELECT COUNT(*) liquor_lines, SUM(bi.quantity) units,
            SUM(bi.line_total) revenue, COUNT(DISTINCT b.id) bills
     FROM bill_items bi
     JOIN bills b ON bi.bill_id=b.id AND COALESCE(b.is_voided,0)=0
     LEFT JOIN inventory_items ii ON ii.id = bi.inventory_item_id
     WHERE date(b.paid_at) BETWEEN '2026-11-01' AND '2026-11-17'
       AND COALESCE(ii.is_liquor,0)=1`))

  P('top bill_items Nov — what is actually selling', all(db,
    `SELECT bi.item_name_snapshot item, SUM(bi.quantity) qty,
            SUM(bi.line_total) rev, bi.inventory_item_id iid,
            COALESCE(ii.is_liquor,-1) is_liq
     FROM bill_items bi
     JOIN bills b ON bi.bill_id=b.id AND COALESCE(b.is_voided,0)=0
     LEFT JOIN inventory_items ii ON ii.id = bi.inventory_item_id
     WHERE date(b.paid_at) BETWEEN '2026-11-01' AND '2026-11-17'
     GROUP BY bi.item_name_snapshot, bi.inventory_item_id
     ORDER BY rev DESC LIMIT 20`))

  P('orders table — ALL statuses, ALL time (is the path used at all?)', all(db,
    `SELECT status, COUNT(*) n, MIN(date(created_at)) first_d, MAX(date(created_at)) last_d
     FROM orders GROUP BY status`))

  P('top sold items Nov — are liquor names even billed?', all(db,
    `SELECT oi.item_name, SUM(oi.quantity) qty, SUM(oi.quantity*oi.unit_price) rev,
            mi.inventory_item_id, COALESCE(ii.is_liquor,-1) is_liquor
     FROM order_items oi
     JOIN orders o ON oi.order_id=o.id
     LEFT JOIN menu_items mi ON oi.menu_item_id=mi.id
     LEFT JOIN inventory_items ii ON mi.inventory_item_id=ii.id
     WHERE o.status='paid' AND date(o.updated_at) BETWEEN '2026-11-01' AND '2026-11-17'
     GROUP BY oi.item_name ORDER BY qty DESC LIMIT 20`))

  // ---------- ISSUE 2: Anmol Spirits / Kapil Alcotec — who are they ----------
  P('suppliers — all rows', all(db,
    `SELECT id, name, created_at FROM suppliers ORDER BY id`))

  P('purchases per supplier', all(db,
    `SELECT s.id, s.name, COUNT(p.id) bills, COALESCE(SUM(p.grand_total),0) total,
            MIN(p.purchase_date) first_bill, MAX(p.purchase_date) last_bill
     FROM suppliers s LEFT JOIN purchases p ON p.supplier_id=s.id
     GROUP BY s.id ORDER BY s.id`))

  P('brands pinned per supplier (preferred_supplier_id)', all(db,
    `SELECT s.id, s.name, COUNT(i.id) brands_pinned
     FROM suppliers s LEFT JOIN inventory_items i
       ON i.preferred_supplier_id=s.id AND COALESCE(i.is_liquor,0)=1
     GROUP BY s.id ORDER BY s.id`))

  P('the two vendors in question — full identity', all(db,
    `SELECT * FROM suppliers WHERE name LIKE '%Anmol%' OR name LIKE '%Kapil%'`))

  P('any supplier-brand link table?', all(db,
    `SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE '%supplier%' OR name LIKE '%brand%')`))

  db.close()
})
