// Stale-order audit — open/held/billed orders pinning tables green.
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db');

(async () => {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', f) });
  const db = new SQL.Database(fs.readFileSync(DB));
  const q = s => { const p = db.prepare(s); const r = []; while (p.step()) r.push(p.getAsObject()); p.free(); return r; };

  console.log('=== ACTIVE ORDERS (open/held/billed) ===');
  q(`SELECT o.id, o.table_id, o.status, o.created_at, o.updated_at,
            t.table_number,
            (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id) items,
            (SELECT COUNT(*) FROM bills b WHERE b.order_id = o.id AND COALESCE(b.is_voided,0)=0) live_bills
     FROM orders o LEFT JOIN tables t ON o.table_id = t.id
     WHERE o.status IN ('open','held','billed')
     ORDER BY o.table_id, o.created_at`)
    .forEach(r => console.log(`  ord${r.id}  T${r.table_number ?? 'null'}  ${r.status}  items=${r.items} liveBills=${r.live_bills}  created=${r.created_at}  upd=${r.updated_at}`));

  console.log('\n=== NON-AVAILABLE TABLES ===');
  q(`SELECT id, table_number, status, merged_into FROM tables WHERE status != 'available' ORDER BY table_number`)
    .forEach(r => console.log(`  T${r.table_number}  ${r.status}${r.merged_into ? '  merged->' + r.merged_into : ''}`));

  console.log('\n=== EMPTY open/held orders (orphan suspects) ===');
  q(`SELECT o.id, o.table_id, o.status, o.created_at
     FROM orders o
     WHERE o.status IN ('open','held')
       AND NOT EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id)
     ORDER BY o.created_at`)
    .forEach(r => console.log(`  ord${r.id}  T${r.table_id}  ${r.status}  created=${r.created_at}`));

  console.log('\n=== billed orders with NO live bill (dangling billed state) ===');
  q(`SELECT o.id, o.table_id, o.status, o.created_at FROM orders o
     WHERE o.status = 'billed'
       AND NOT EXISTS (SELECT 1 FROM bills b WHERE b.order_id = o.id AND COALESCE(b.is_voided,0)=0)`)
    .forEach(r => console.log(`  ord${r.id}  T${r.table_id}  created=${r.created_at}`));

  db.close();
})();
