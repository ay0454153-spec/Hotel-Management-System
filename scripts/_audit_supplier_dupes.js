// Audit supplier duplicates + link refs in the active client DB.
const init = require('sql.js');
const fs = require('fs');
const path = require('path');
const client = process.argv[2] || JSON.parse(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'client.json'), 'utf8')).active;
const dbPath = path.join(process.env.APPDATA, 'samindra', 'clients', client, 'samindra.db');
console.log('DB:', dbPath);
init().then(async (SQL) => {
  const db = new SQL.Database(fs.readFileSync(dbPath));
  const q = (s, p = []) => { const st = db.prepare(s); st.bind(p); const r = []; while (st.step()) r.push(st.getAsObject()); st.free(); return r; };

  console.log('\n=== suppliers ===');
  q('SELECT id, name, COALESCE(phone,\'\') phone, COALESCE(gstin,\'\') gstin, COALESCE(created_at,\'\') created FROM suppliers ORDER BY name COLLATE NOCASE')
    .forEach(r => console.log(JSON.stringify(r)));

  const hasTable = (n) => q("SELECT name FROM sqlite_master WHERE type='table' AND name=?", [n]).length > 0;
  const dues = hasTable('supplier_dues'), pays = hasTable('supplier_payments');

  console.log('\n=== link counts per supplier ===');
  const cols = [
    "SELECT COUNT(*) FROM purchases p WHERE p.supplier_id=s.id",
    dues ? "SELECT COUNT(*) FROM supplier_dues d WHERE d.supplier_id=s.id" : "SELECT 0",
    dues ? "SELECT COUNT(*) FROM supplier_dues d WHERE d.supplier_id=s.id AND d.status='open'" : "SELECT 0",
    pays ? "SELECT COUNT(*) FROM supplier_payments sp WHERE sp.supplier_id=s.id" : "SELECT 0",
    hasTable('inventory_items') ? "SELECT COUNT(*) FROM inventory_items i WHERE i.preferred_supplier_id=s.id" : "SELECT 0",
    hasTable('expenses') ? "SELECT COUNT(*) FROM expenses e WHERE e.supplier_id=s.id" : "SELECT 0",
  ];
  q(`SELECT s.id, s.name,
    (${cols[0]}) purchases,
    (${cols[1]}) dues_all,
    (${cols[2]}) dues_open,
    (${cols[3]}) payments,
    (${cols[4]}) pinned_items,
    (${cols[5]}) expenses
    FROM suppliers s ORDER BY s.name COLLATE NOCASE`).forEach(r => console.log(JSON.stringify(r)));

  console.log('\n=== open dues / unpaid purchases detail ===');
  if (dues) {
    q(`SELECT 'due' kind, d.id, d.supplier_id sid, s.name, d.amount, d.paid_amount, (d.amount-d.paid_amount) bal, d.due_date
       FROM supplier_dues d LEFT JOIN suppliers s ON s.id=d.supplier_id
       WHERE d.status='open' AND (d.amount-d.paid_amount) > 0.005
       ORDER BY 3, 2`).forEach(r => console.log(JSON.stringify(r)));
  }
  q(`SELECT 'purchase' kind, p.id, p.supplier_id sid, s.name, p.total_amount amount, p.paid_amount, (p.total_amount-p.paid_amount) bal, p.invoice_date dt, p.status
     FROM purchases p LEFT JOIN suppliers s ON s.id=p.supplier_id
     WHERE (p.total_amount-p.paid_amount) > 0.005 AND p.status != 'cancelled'
     ORDER BY 3, 2`).forEach(r => console.log(JSON.stringify(r)));

  // name-similarity heuristic: same normalized stem → candidate dupes
  console.log('\n=== normalized-name dupe candidates ===');
  const all = q('SELECT id, name FROM suppliers');
  const norm = (n) => String(n).toLowerCase().replace(/[^a-z0-9]/g, ' ').replace(/\b(ltd|limited|pvt|private|llp|co|and|the|mr|mrs|shri|smt)\b/g, '').replace(/\s+/g, ' ').trim();
  const groups = {};
  for (const s of all) { const k = norm(s.name); (groups[k] = groups[k] || []).push(s); }
  for (const [k, g] of Object.entries(groups)) if (g.length > 1) console.log(JSON.stringify({ key: k, dupes: g }));
});
