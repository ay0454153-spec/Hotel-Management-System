// Wipe ALL transaction/history rows on the patched client file — bills=0 fresh state.
// Keeps: menu_items, categories, suppliers, users, tables(master), settings, tax, prices,
// scm_code_map, excise archive, daily_register_items.
// IN/OUT: Downloads\Hotel_Deepali_forClient\samindra.db (v102, in-place)
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const F = 'C:\\Users\\sachR\\Downloads\\Hotel_Deepali_forClient\\samindra.db';
const BAK = F.replace(/\.db$/, '.prewipe.bak');

// transaction/history tables — existence-checked, masters untouched
const WIPE = [
  'bills', 'bill_items', 'payments', 'bill_sequences', 'sales_returns', 'sales_return_items',
  'orders', 'order_items', 'order_v2_status', 'kot_tickets', 'kot_items', 'bot_tickets', 'bot_items',
  'bar_order_tickets', 'kitchen_order_tickets', 'order_deltas',
  'shifts', 'shift_events', 'stock_movements', 'stock_verifications', 'verifications',
  'daily_register_reports', 'daily_register_movements', 'daily_register_verify',
  'idempotency_keys', 'reporting_periods', 'audit_events',
  'expenses', 'purchases', 'purchase_items', 'purchase_payments',
  'khata_ledger', 'khata_payments', 'customer_ledger', 'customer_payments', 'credit_ledger',
  'cloud_uploads', 'outbox', 'lan_devices', 'mobile_drafts', 'bill_print_log',
];

initSqlJs().then(SQL => {
  fs.copyFileSync(F, BAK);
  console.log('backup:', BAK);
  const db = new SQL.Database(fs.readFileSync(F));
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o; };
  const run = (s, p = []) => { const st = db.prepare(s); st.bind(p); st.step(); st.free(); };
  const one = s => all(s)[0];
  const tables = all("SELECT name FROM sqlite_master WHERE type='table'").map(t => t.name);

  db.run('BEGIN');
  try {
    for (const t of WIPE) {
      if (!tables.includes(t)) continue;
      const n = one(`SELECT COUNT(*) n FROM ${t}`).n;
      if (n > 0) { run(`DELETE FROM ${t}`); console.log(`wiped ${t}: ${n}`); }
    }
    // zero stock on every SKU
    const stockCols = all('PRAGMA table_info(inventory_items)').map(c => c.name).filter(c => /stock/.test(c));
    console.log('stock cols:', stockCols.join(','));
    run(`UPDATE inventory_items SET ${stockCols.map(c => `${c}=0`).join(', ')}`);
    // reset table occupancy if the column exists
    const tCols = all('PRAGMA table_info(tables)').map(c => c.name);
    if (tCols.includes('status')) run("UPDATE tables SET status='available' WHERE status NOT IN ('available','inactive')");
    // reset autoincrement counters for wiped tables
    const seqTables = all("SELECT name FROM sqlite_sequence").map(r => r.name);
    for (const t of WIPE) if (seqTables.includes(t)) run('DELETE FROM sqlite_sequence WHERE name=?', [t]);
    db.run('COMMIT');
  } catch (e) { db.run('ROLLBACK'); console.log('TX FAILED:', e.message); process.exit(1); }

  fs.writeFileSync(F, Buffer.from(db.export()));
  console.log('wrote:', F, fs.statSync(F).size);
  const counts = {};
  for (const t of ['bills', 'bill_items', 'payments', 'orders', 'order_items', 'shifts', 'stock_movements', 'expenses', 'purchases', 'purchase_items']) {
    if (tables.includes(t)) counts[t] = one(`SELECT COUNT(*) n FROM ${t}`).n;
  }
  console.log('tx counts:', JSON.stringify(counts));
  console.log('nonzero stock:', one('SELECT COUNT(*) n FROM inventory_items WHERE current_stock<>0 OR store_stock<>0 OR counter_stock<>0').n);
  console.log('kept — menu:', one('SELECT COUNT(*) n FROM menu_items').n, '| cats:', one('SELECT COUNT(*) n FROM categories').n, '| suppliers:', one('SELECT COUNT(*) n FROM suppliers').n, '| users:', one('SELECT COUNT(*) n FROM users').n, '| tables:', one('SELECT COUNT(*) n FROM tables').n, '| archive:', one('SELECT COUNT(*) n FROM excise_archive_items').n);
  console.log('cats:', JSON.stringify(all('SELECT name FROM categories ORDER BY name')));
  console.log('identity:', JSON.stringify(all("SELECT key,value FROM settings WHERE key IN ('restaurant_name','excise_district')")));
  console.log('integrity:', JSON.stringify(all('PRAGMA integrity_check')[0]), '| fk:', all('PRAGMA foreign_key_check').length, '| schema v:', one('SELECT MAX(version) v FROM schema_version').v);
  db.close();
}).catch(e => console.log('ERR', e.message));
