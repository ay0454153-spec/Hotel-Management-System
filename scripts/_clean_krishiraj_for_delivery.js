// Delivery prep: wipe transactional/test rows from hotel-krishiraj DB while
// KEEPING the seeded catalog, tables, owner user, identity settings, and the
// sukhsagar-lineage gap tables (guest_orders etc. — schema the installed build
// expects). Produces a "day-1" DB: fresh client, zero business activity.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const B = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-krishiraj', 'hotel-krishiraj.db');
const WIPE = [
  'audit_events', 'bar_order_items', 'bar_orders', 'bill_items', 'bill_sequences',
  'bills', 'cloud_approvals', 'cloud_uploads', 'commercial_idempotency_keys',
  'daily_register_items', 'daily_register_reports', 'daily_stock_verifications',
  'excise_archive_items', 'excise_archive_movements', 'expenses', 'guest_orders',
  'kot_items', 'kot_tickets', 'mrp_history', 'order_items', 'order_v2_status',
  'orders', 'payment_corrections', 'payments', 'price_change_audit',
  'purchase_items', 'purchases', 'reconciliation_runs', 'reporting_periods',
  'sales_return_items', 'sales_returns', 'shifts', 'staff_attendance',
  'stock_movements', 'stock_transfer_items', 'stock_transfers', 'supplier_dues',
  'supplier_payments', 'waiter_tasks', 'handler_payments', 'lan_devices',
];
(async () => {
  const SQL = await initSqlJs({ locateFile: f => require.resolve(`sql.js/dist/${f}`) });
  fs.copyFileSync(B, `${B}.pre-deliver-${Date.now()}`);
  const db = new SQL.Database(fs.readFileSync(B));
  const q = s => { const st = db.prepare(s); const r = []; while (st.step()) r.push(st.getAsObject()); st.free(); return r; };
  for (const t of WIPE) { try { db.run(`DELETE FROM "${t}"`); } catch (_) {} }
  // Reset autoincrement so bill/order numbering starts at 1 on their machine.
  try { db.run('DELETE FROM sqlite_sequence'); } catch (_) {}
  // Tables back to clean state.
  try { db.run("UPDATE tables SET status='available', current_waiter_id=NULL, merged_into=NULL"); } catch (_) {}
  // Customers: fresh client — drop any test entry too.
  try { db.run('DELETE FROM customers'); db.run('DELETE FROM customer_groups'); } catch (_) {}
  fs.writeFileSync(B, Buffer.from(db.export()));
  console.log('VERIFY — menu', q('SELECT COUNT(*) c FROM menu_items')[0].c,
    '· inv', q('SELECT COUNT(*) c FROM inventory_items')[0].c,
    '· cats', q('SELECT COUNT(*) c FROM categories')[0].c,
    '· tables', q('SELECT COUNT(*) c FROM tables')[0].c,
    '· users', q('SELECT COUNT(*) c FROM users')[0].c,
    '· bills', q('SELECT COUNT(*) c FROM bills')[0].c,
    '· orders', q('SELECT COUNT(*) c FROM orders')[0].c,
    '· bill_items', q('SELECT COUNT(*) c FROM bill_items')[0].c,
    '· schema', q('SELECT COUNT(*) c FROM schema_version')[0].c);
  db.close();
})().catch(e => { console.error(e); process.exit(1); });
